use crate::common::error::AppError;
use axum::{
    extract::ws::{Message, WebSocketUpgrade},
    http::{header, HeaderMap},
    response::Response,
};
use sqlx::{postgres::PgListener, PgPool};
use tokio::{
    sync::broadcast,
    time::{interval_at, sleep, Duration, Instant},
};
use uuid::Uuid;

#[derive(Clone, Copy, PartialEq, Eq)]
pub enum LiveEvent {
    Board(Uuid),
    Notifications(Uuid),
    RefreshAll,
}

pub async fn listen(pool: PgPool, events: broadcast::Sender<LiveEvent>) {
    loop {
        if let Ok(mut listener) = PgListener::connect_with(&pool).await {
            if listener
                .listen_all(["kanbrix_board", "kanbrix_notifications"])
                .await
                .is_ok()
            {
                let _ = events.send(LiveEvent::RefreshAll);
                while let Ok(Some(message)) = listener.try_recv().await {
                    if let Ok(id) = message.payload().parse() {
                        let event = match message.channel() {
                            "kanbrix_board" => LiveEvent::Board(id),
                            "kanbrix_notifications" => LiveEvent::Notifications(id),
                            _ => continue,
                        };
                        let _ = events.send(event);
                    }
                }
            }
        }
        sleep(Duration::from_secs(2)).await;
    }
}

pub fn require_origin(
    headers: &HeaderMap,
    configured: &str,
    development: bool,
) -> Result<(), AppError> {
    let origin = headers
        .get(header::ORIGIN)
        .and_then(|value| value.to_str().ok());
    let configured = configured.trim_end_matches('/');
    if origin == Some(configured) {
        return Ok(());
    }
    if development {
        let loopback = |value: &str| {
            let url = reqwest::Url::parse(value).ok()?;
            (url.scheme() == "http"
                && matches!(url.host_str(), Some("localhost" | "127.0.0.1" | "[::1]")))
            .then(|| url.port_or_known_default())
            .flatten()
        };
        if origin
            .and_then(loopback)
            .is_some_and(|port| loopback(configured) == Some(port))
        {
            return Ok(());
        }
    }
    Err(AppError::Forbidden("Invalid live update origin".into()))
}

pub fn refresh_socket(
    ws: WebSocketUpgrade,
    mut events: broadcast::Receiver<LiveEvent>,
    scope: LiveEvent,
) -> Response {
    ws.on_upgrade(move |mut socket| async move {
        // Reauthenticate on reconnect. Send invalidations without exposing IDs or data.
        let expiry = sleep(Duration::from_secs(60));
        tokio::pin!(expiry);
        let heartbeat_period = Duration::from_secs(25);
        let mut heartbeat = interval_at(Instant::now() + heartbeat_period, heartbeat_period);
        if socket.send(Message::Text("refresh".into())).await.is_err() {
            return;
        }
        loop {
            tokio::select! {
                _ = &mut expiry => {
                    let _ = socket.send(Message::Close(None)).await;
                    break;
                }
                _ = heartbeat.tick() => {
                    if socket.send(Message::Ping(Default::default())).await.is_err() {
                        break;
                    }
                }
                message = socket.recv() => {
                    if !matches!(message, Some(Ok(Message::Pong(_) | Message::Ping(_)))) {
                        break;
                    }
                }
                result = events.recv() => {
                    match result {
                        Ok(event) if event != scope && event != LiveEvent::RefreshAll => continue,
                        Err(broadcast::error::RecvError::Closed) => break,
                        _ => {}
                    }
                    if socket.send(Message::Text("refresh".into())).await.is_err() {
                        break;
                    }
                }
            }
        }
    })
}
