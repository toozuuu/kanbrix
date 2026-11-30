use std::{collections::HashSet, sync::LazyLock};

use scraper::{ElementRef, Html, Selector};
use serde_json::json;
use sqlx::PgConnection;
use uuid::Uuid;

use crate::common::error::AppError;

pub enum MentionTarget<'a> {
    Issue {
        id: Uuid,
        title: &'a str,
    },
    Comment {
        issue_id: Uuid,
        id: Uuid,
        title: &'a str,
    },
    Doc {
        id: Uuid,
        title: &'a str,
    },
}

fn mentioned_users(content: &str) -> HashSet<Uuid> {
    static MENTIONS: LazyLock<Selector> =
        LazyLock::new(|| Selector::parse("span[data-mention-id]").expect("valid mention selector"));

    if !content.trim_start().starts_with('<') || !content.contains("data-mention-id") {
        return HashSet::new();
    }

    Html::parse_fragment(content)
        .select(&MENTIONS)
        .filter(|element| {
            element
                .text()
                .next()
                .is_some_and(|text| text.starts_with('@'))
                && !element
                    .ancestors()
                    .filter_map(ElementRef::wrap)
                    .any(|ancestor| matches!(ancestor.value().name(), "pre" | "code" | "template"))
        })
        .filter_map(|element| Uuid::parse_str(element.attr("data-mention-id")?).ok())
        .collect()
}

pub async fn notify_new_mentions(
    conn: &mut PgConnection,
    actor_id: Uuid,
    project_id: Uuid,
    target: MentionTarget<'_>,
    previous: &str,
    current: &str,
) -> Result<(), AppError> {
    if current == previous {
        return Ok(());
    }
    let current_users = mentioned_users(current);
    if current_users.is_empty() {
        return Ok(());
    }
    let previous_users = mentioned_users(previous);
    let recipients: Vec<Uuid> = current_users
        .difference(&previous_users)
        .copied()
        .filter(|id| *id != actor_id)
        .collect();
    if recipients.is_empty() {
        return Ok(());
    }

    let (kind, payload) = match target {
        MentionTarget::Issue { id, title } => {
            ("issue.mention", json!({ "issue_id": id, "title": title }))
        }
        MentionTarget::Comment {
            issue_id,
            id,
            title,
        } => (
            "comment.mention",
            json!({ "issue_id": issue_id, "comment_id": id, "title": title }),
        ),
        MentionTarget::Doc { id, title } => (
            "doc.mention",
            json!({ "project_id": project_id, "doc_id": id, "title": title }),
        ),
    };

    sqlx::query(
        "INSERT INTO notifications (recipient_id, actor_id, type, payload)
         SELECT member.user_id, $1, $2, $3
         FROM projects project
         JOIN workspace_members member ON member.workspace_id = project.workspace_id
         WHERE project.id = $4 AND member.user_id = ANY($5)",
    )
    .bind(actor_id)
    .bind(kind)
    .bind(payload)
    .bind(project_id)
    .bind(recipients)
    .execute(conn)
    .await?;

    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn finds_only_structured_mentions_and_deduplicates_ids() {
        let member = Uuid::new_v4();
        let ignored = Uuid::new_v4();
        let content = format!(
            r#"<p>@Plain <span data-mention-id="invalid">@Invalid</span>
            <span data-mention-id="{member}">@Member</span>
            <span title="tag" data-mention-id='{member}'>@Member</span>
            <span data-mention-id="{ignored}">Ordinary text</span>
            <!-- <span data-mention-id="{ignored}">@Comment</span> -->
            <code><span data-mention-id="{ignored}">@Code</span></code></p>"#,
        );

        assert_eq!(mentioned_users(&content), HashSet::from([member]));
        assert!(mentioned_users(&format!(
            "```html\n<span data-mention-id=\"{member}\">@Member</span>\n```"
        ))
        .is_empty());
    }
}
