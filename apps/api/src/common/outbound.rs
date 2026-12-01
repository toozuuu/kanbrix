use std::net::{IpAddr, SocketAddr};

use super::error::AppError;

pub async fn pin_public_destination(
    url: &reqwest::Url,
    client: reqwest::ClientBuilder,
) -> Result<reqwest::Client, AppError> {
    let host = url
        .host_str()
        .ok_or_else(|| AppError::BadRequest("Destination host is required".into()))?;
    let port = url
        .port_or_known_default()
        .ok_or_else(|| AppError::BadRequest("Destination port is required".into()))?;
    let addresses: Vec<SocketAddr> = if let Ok(ip) = host.trim_matches(['[', ']']).parse::<IpAddr>()
    {
        vec![SocketAddr::new(ip, port)]
    } else {
        tokio::time::timeout(
            std::time::Duration::from_secs(5),
            tokio::net::lookup_host((host, port)),
        )
        .await
        .ok()
        .and_then(Result::ok)
        .ok_or_else(|| AppError::BadRequest("Could not resolve destination host".into()))?
        .collect()
    };
    if addresses.is_empty() {
        return Err(AppError::BadRequest(
            "Destination host did not resolve to an address".into(),
        ));
    }
    if addresses
        .iter()
        .any(|address| !is_public_destination(address.ip()))
    {
        return Err(AppError::Forbidden(
            "Destination must resolve only to public addresses".into(),
        ));
    }
    build_pinned_client(host, addresses[0], client)
}

pub(crate) fn build_pinned_client(
    host: &str,
    address: SocketAddr,
    client: reqwest::ClientBuilder,
) -> Result<reqwest::Client, AppError> {
    client
        .redirect(reqwest::redirect::Policy::none())
        .no_proxy()
        .resolve(host, address)
        .build()
        .map_err(|_| AppError::Internal("Failed to initialize outbound HTTP client".into()))
}

pub(crate) fn is_public_destination(ip: IpAddr) -> bool {
    match ip {
        IpAddr::V4(ip) => {
            let [a, b, c, _] = ip.octets();
            !(a == 0
                || a == 10
                || a == 127
                || a >= 224
                || (a == 100 && (64..=127).contains(&b))
                || (a == 169 && b == 254)
                || (a == 172 && (16..=31).contains(&b))
                || (a == 192
                    && (b == 168
                        || (b == 0 && c == 0)
                        || (b == 0 && c == 2)
                        || (b == 88 && c == 99)))
                || (a == 198 && ((b == 18 || b == 19) || (b == 51 && c == 100)))
                || (a == 203 && b == 0 && c == 113))
        }
        IpAddr::V6(ip) => {
            if let Some(mapped) = ip.to_ipv4_mapped() {
                return is_public_destination(IpAddr::V4(mapped));
            }
            let segments = ip.segments();
            // Only global-unicast space (2000::/3) can be a public destination.
            (segments[0] & 0xe000) == 0x2000
                && !(segments[0] == 0x2001 && (segments[1] <= 0x01ff || segments[1] == 0x0db8))
                // Documentation prefix 3fff::/20 is not a public destination.
                && !(segments[0] == 0x3fff && (segments[1] & 0xf000) == 0)
                && segments[0] != 0x2002
                && !ip.is_unique_local()
                && !ip.is_unicast_link_local()
        }
    }
}
