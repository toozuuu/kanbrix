"""Exercise organization configuration against the disposable Compose stack."""
import json
import os
import secrets
from http.cookiejar import CookieJar
from urllib.error import HTTPError
from urllib.parse import parse_qs, urlsplit
from urllib.request import HTTPCookieProcessor, Request, build_opener
from uuid import uuid4


ORIGIN = os.environ.get("KANBRIX_TEST_ORIGIN", "http://localhost:5173")


def account(register=True):
    client = build_opener(HTTPCookieProcessor(CookieJar()))

    def call(path, method="GET", body=None, token=None):
        headers = {"Content-Type": "application/json"}
        if token:
            headers["Authorization"] = "Bearer " + token
        data = json.dumps(body).encode() if body is not None else None
        req = Request(ORIGIN + "/api/v1" + path, data=data, headers=headers, method=method)
        with client.open(req, timeout=10) as res:
            result = res.read()
            return json.loads(result) if result else None
    if register:
        call("/auth/register", "POST", {"email": secrets.token_hex(8) + "@example.test",
                                        "password": secrets.token_urlsafe(24), "name": "Support test"})
    return call


def reject(status, fn):
    try:
        fn()
    except HTTPError as error:
        assert error.code == status, (error.code, error.read())
    else:
        raise AssertionError("Expected HTTP " + str(status))


def main():
    admin, outsider = account(), account()
    workspace_id = admin("/workspaces")[0]["id"]
    ws = "/workspaces/" + workspace_id
    invitee = account(register=False)
    email = secrets.token_hex(8) + "@example.test"
    signup = {"name": "Invited account", "email": email, "password": secrets.token_urlsafe(24)}
    route = ws + "/invitations"
    previous_invitation = admin(route, "POST", {"email": email, "role": "Member"})
    invitation = admin(route, "POST", {"email": email, "role": "Viewer"})
    assert not invitation["email_sent"] and not invitation["notified_existing_user"]
    invitee("/auth/register", "POST", signup)
    assert all(row["id"] != workspace_id for row in invitee("/workspaces"))
    assert not any(row["type"] == "workspace.invitation" for row in invitee("/notifications"))
    invitation = admin(route, "POST", {"email": email, "role": "Viewer"})
    assert not invitation["notified_existing_user"]
    assert not any(row["type"] == "workspace.invitation" for row in invitee("/notifications"))
    login = {key: signup[key] for key in ("email", "password")}
    previous_token = parse_qs(urlsplit(previous_invitation["invitation_link"]).fragment)["invite"][0]
    reject(400, lambda: invitee("/auth/login", "POST", {**login, "invitation_token": previous_token}))
    token = parse_qs(urlsplit(invitation["invitation_link"]).fragment)["invite"][0]
    invitee("/auth/login", "POST", {**login, "invitation_token": token})
    notifications = [
        row for row in invitee("/notifications")
        if row["type"] == "workspace.invitation" and row["payload"]["workspace_id"] == workspace_id
    ]
    assert len(notifications) == 1
    notification = notifications[0]
    assert notification["read_at"] is None and notification["payload"]["role"] == "Viewer"
    accept = "/invitations/" + notification["payload"]["invitation_id"] + "/accept"
    reject(400, lambda: outsider(accept, "POST"))
    accepted = invitee(accept, "POST")
    assert accepted["id"] == workspace_id and accepted["role"] == "Viewer"
    assert any(row["id"] == workspace_id and row["role"] == "Viewer" for row in invitee("/workspaces"))
    assert any(row["email"] == email and row["role"] == "Viewer" for row in admin(ws + "/members"))
    assert any(row["id"] == notification["id"] and row["read_at"] for row in invitee("/notifications"))
    reject(400, lambda: invitee(accept, "POST"))

    new_email = secrets.token_hex(8) + "@example.test"
    new_invitation = admin(route, "POST", {"email": new_email, "role": "Member"})
    new_token = parse_qs(urlsplit(new_invitation["invitation_link"]).fragment)["invite"][0]
    new_invitee = account(register=False)
    new_signup = {**signup, "password": secrets.token_urlsafe(24), "invitation_token": new_token}
    reject(400, lambda: new_invitee("/auth/register", "POST", {
        **new_signup, "email": secrets.token_hex(8) + "@example.test",
    }))
    new_invitee("/auth/register", "POST", {**new_signup, "email": new_email})
    new_notification = next(row for row in new_invitee("/notifications") if row["type"] == "workspace.invitation")
    new_accept = "/invitations/" + new_notification["payload"]["invitation_id"] + "/accept"
    assert new_invitee(new_accept, "POST")["role"] == "Member"

    config = ws + "/configuration"
    original = admin(config)
    draft = json.loads(json.dumps(original))
    field = str(uuid4())
    draft["configuration"].update({
        "brand": "Example Support", "types": ["Ticket"],
        "fields": [{"id": field, "label": "Customer impact", "required": True, "kind": "select",
                    "options": ["high", "low"], "issue_type": "Ticket"}],
        "templates": [{"name": "Support", "sprints": False,
                       "columns": [{"name": "Triage", "category": "Todo"}, {"name": "Resolved", "category": "Done"}]}],
    })
    assert admin(config + "/preview", "POST", draft["configuration"])["issues_missing_required_fields"] == 0
    saved = admin(config, "PUT", draft)
    reject(409, lambda: admin(config, "PUT", draft))
    reject(403, lambda: outsider(config))
    project = admin(ws + "/projects", "POST", {"name": "Support desk", "project_key": "DESK", "template": "Support"})
    prefix = "/projects/" + project["id"]
    assert not admin(prefix + "/workflow")["sprints"]
    reject(400, lambda: admin(prefix + "/sprints", "POST", {"name": "Disabled sprint"}))
    hooks = ws + "/integrations"
    admin(hooks, "PUT", {"events": ["issue.created"], "destination": "", "notify_assignee": False})
    key = admin(hooks + "/credential", "POST", True)["token"]
    body = {"title": "Customer request", "type": "Ticket", "status_id": project["statuses"][0]["id"]}
    reject(400, lambda: admin(prefix + "/issues", "POST", body))
    body["custom_values"] = {field: "high"}
    issue = admin(prefix + "/issues", "POST", body)
    assert admin(prefix + "/issues?field_id=" + field + "&field_value=high")[0]["id"] == issue["id"]
    assert admin(hooks + "/events", token=key)[0]["payload"]["issue_id"] == issue["id"]
    admin(hooks + "/credential", "POST", False)
    reject(401, lambda: admin(hooks + "/events", token=key))
    restored = admin(config, "PUT", {**original, "revision": saved["revision"]})
    assert restored["configuration"] == original["configuration"]
    assert admin("/issues/" + issue["id"])["custom_values"][field] == "high"


if __name__ == "__main__":
    main()
