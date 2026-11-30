"""Exercise the signed-in workload chart and settings on a disposable Compose stack."""
import json
import os
from pathlib import Path
from urllib.parse import parse_qs, urlsplit
from uuid import uuid4
from playwright.sync_api import sync_playwright, expect

ORIGIN = os.environ.get("KANBRIX_BROWSER_TEST_ORIGIN", "http://localhost:5173")


def account(context, name):
    email = f"{uuid4()}@example.test"
    password = str(uuid4())
    response = context.request.post("/api/v1/auth/register", data={
        "email": email, "name": name, "password": password,
    })
    assert response.ok, response.status
    return email, password, context.request.get("/api/v1/auth/me").json()


def check_settings_tabs(page):
    geometry = """items => {
        const nav = items[0].closest('nav').getBoundingClientRect();
        return [nav.width, items.map(item => {
            const {x, y, width} = item.getBoundingClientRect();
            return [x - nav.x, y - nav.y, width].map(Math.round);
        })];
    }"""
    page.goto("/settings")
    settings = page.get_by_role("navigation", name="Settings sections")
    expect(settings.get_by_role("link", name="Integrations")).to_be_visible()
    links = settings.get_by_role("link")
    positions = links.evaluate_all(geometry)
    settings.get_by_role("link", name="System information").click()
    panel = page.get_by_role("heading", name="System information").locator("..")
    expect(panel).to_be_visible()
    assert panel.evaluate("el => getComputedStyle(el).animationName") == "none"
    assert links.evaluate_all(geometry) == positions

    settings.get_by_role("link", name="Organization").click()
    sections = page.get_by_role("navigation", name="Configuration sections")
    calendar = sections.get_by_role("button", name="Calendar")
    expect(calendar).to_be_visible()
    buttons = sections.get_by_role("button")
    positions = buttons.evaluate_all(geometry)
    calendar.click()
    sections.get_by_role("button", name="History").click()
    expect(page.get_by_role("heading", name="Revision history")).to_be_visible()
    expect(page).to_have_url(ORIGIN + "/settings?view=organization&section=History")
    assert buttons.evaluate_all(geometry) == positions
    page.go_back()
    expect(calendar).to_have_attribute("aria-current", "page")


with sync_playwright() as playwright:
    browser = playwright.chromium.launch()
    owner = browser.new_context(base_url=ORIGIN)
    member = browser.new_context(base_url=ORIGIN)
    _, _, ada = account(owner, "Ada")
    email, password, kai = account(member, "Kai")
    api = owner.request
    ws = api.get("/api/v1/workspaces").json()[0]["id"]
    base = f"/api/v1/workspaces/{ws}"
    page = owner.new_page()
    page.goto("/projects")
    page.get_by_role("button", name="Create Project", exact=True).last.click()
    modal = page.get_by_role("dialog")
    modal.get_by_label("Project Name").fill("Pilot")
    modal.get_by_label("Project Key", exact=False).fill("PILOT")
    modal.get_by_role("button", name="Create Project", exact=True).click()
    expect(page.get_by_role("heading", name="Start working in Pilot")).to_be_visible()
    page.get_by_role("button", name="Invite a teammate").click()
    expect(page).to_have_url(ORIGIN + "/members")
    page.get_by_role("button", name="Invite Member", exact=True).click()
    invite = page.get_by_role("dialog")
    invite.locator("input[type=email]").fill(email)
    invite.get_by_role("button", name="Send Invitation").click()
    invite_link = invite.get_by_role("textbox", name="Invitation link").input_value()
    invitation_token = parse_qs(urlsplit(invite_link).fragment)["invite"][0]
    assert all(w["id"] != ws for w in member.request.get("/api/v1/workspaces").json())
    accepted = member.request.post("/api/v1/auth/login", data={
        "email": email, "password": password, "invitation_token": invitation_token,
    })
    assert accepted.ok and accepted.json()["joined_workspace_id"] == ws
    invite.get_by_role("button", name="Done").click()
    expect(invite).not_to_be_visible()
    project = next(p for p in api.get(base + "/projects").json() if p["project_key"] == "PILOT")
    project = api.get("/api/v1/projects/" + project["id"]).json()
    stages = {s["category"]: s["id"] for s in project["statuses"]}
    page.goto("/settings?view=integrations")
    page.get_by_role("button", name="CSV / JSON File").click()
    page.get_by_label("Choose CSV or JSON file").set_input_files({
        "name": "jira-export.csv", "mimeType": "text/csv",
        "buffer": (b"Issue key,Summary,Status,Issue Type,Labels,Labels\n"
                   b"SRC-1,Review release,Todo,Task,web,release\n"
                   b"SRC-2,Prepare notes,Todo,Task,docs,release\n"
                   b"SRC-3,Check build,Todo,Bug,ci,release\n"),
    })
    page.get_by_label("Destination project").select_option(project["id"])
    for expected in ("created", "updated"):
        page.get_by_role("button", name="Sync 3 Tickets to Kanbrix").click()
        expect(page.get_by_text(f"3 {expected}", exact=False).first).to_be_visible()
        with page.expect_download() as download:
            page.get_by_role("button", name="Download import report").click()
        report = json.loads(Path(download.value.path()).read_text())
        assert report[expected] == 3
        assert [row["external_id"] for row in report["outcomes"]] == ["SRC-1", "SRC-2", "SRC-3"]
    page.goto("/dashboard")
    chart = page.get_by_role("region", name="Member workload")
    for key, person in [("PILOT-1 Review release", ada), ("PILOT-2 Prepare notes", ada), ("PILOT-3 Check build", kai)]:
        chart.get_by_role("button", name="Unassigned", exact=False).click()
        chart.get_by_role("button", name=key).click()
        dialog = page.get_by_role("dialog")
        dialog.get_by_role("button", name="Edit issue").click()
        select = dialog.get_by_label("Assignee", exact=False)
        select.select_option(person["id"])
        with page.expect_response(lambda r: r.request.method == "PATCH" and "/issues/" in r.url) as update:
            dialog.get_by_role("button", name="Save", exact=True).click()
        assert update.value.ok
        expect(dialog.get_by_role("button", name="Edit issue")).to_be_visible()
        page.keyboard.press("Escape")
    expect(chart.get_by_role("button", name="Ada", exact=False)).to_contain_text("67%")
    expect(chart.get_by_role("button", name="Kai", exact=False)).to_contain_text("33%")
    chart.get_by_role("button", name="Ada", exact=False).click()
    chart.get_by_role("button", name="PILOT-1 Review release").click()
    page.get_by_role("dialog").get_by_role("button", name="Edit issue").click()
    page.get_by_label("Status", exact=True).select_option(stages["Done"])
    with page.expect_response(lambda r: r.request.method == "PATCH" and "/issues/" in r.url) as update:
        page.get_by_role("dialog").get_by_role("button", name="Save", exact=True).click()
    assert update.value.ok
    expect(page.get_by_role("dialog").get_by_role("button", name="Edit issue")).to_be_visible()
    page.keyboard.press("Escape")
    expect(chart.get_by_text("1 (50%)", exact=True)).to_have_count(2)
    label_response = api.post(base + "/labels", data={"project_id": project["id"], "name": "One save"})
    assert label_response.ok, label_response.text()
    label_id = label_response.json()["id"]
    board_issue_id = api.get(base + "/search?q=PILOT-2").json()[0]["id"]
    issue_api = f"/api/v1/issues/{board_issue_id}"
    page.goto("/kanban")
    card = page.get_by_text("PILOT-2", exact=True)
    card.click()
    board_issue = page.get_by_role("dialog", name="PILOT-2", exact=True)
    expect(board_issue.get_by_role("heading", name="Prepare notes")).to_be_visible()
    expect(board_issue.get_by_text("Assignee", exact=True).locator("..").locator("dd")).to_have_text("Ada")
    expect(board_issue.get_by_role("combobox")).to_have_count(0)
    expect(board_issue.get_by_role("textbox")).to_have_count(0)
    expect(board_issue.get_by_role("button", name="Delete issue")).to_have_count(0)
    board_issue.get_by_role("button", name="Edit issue").click()
    expect(board_issue.get_by_role("combobox", name="Status", exact=True)).to_be_visible()
    board_issue.get_by_label("Title", exact=True).fill("Discard this title")
    board_issue.get_by_label("Priority", exact=True).select_option("High")
    board_issue.get_by_role("checkbox", name="One save").check()
    board_issue.get_by_role("button", name="Delete issue").click()
    confirmation = page.get_by_role("dialog", name="Delete issue?")
    expect(confirmation).to_be_visible()
    page.keyboard.press("Escape")
    expect(confirmation).not_to_be_visible()
    expect(board_issue.get_by_label("Title", exact=True)).to_have_value("Discard this title")
    board_issue.get_by_role("button", name="Cancel", exact=True).click()
    expect(board_issue.get_by_role("heading", name="Prepare notes")).to_be_visible()
    original = api.get(issue_api).json()
    assert original["title"] == "Prepare notes" and original["priority"] != "High"
    assert label_id not in [label["id"] for label in original["labels"]]
    expect(board_issue.get_by_role("combobox")).to_have_count(0)

    board_issue.get_by_role("button", name="Edit issue").click()
    board_issue.get_by_label("Title", exact=True).fill("Prepare updated notes")
    board_issue.get_by_role("textbox", name="Edit description").fill("Release details")
    board_issue.get_by_label("Priority", exact=True).select_option("High")
    board_issue.get_by_role("checkbox", name="One save").check()
    assert api.get(issue_api).json()["title"] == "Prepare notes"
    issue_route = "**" + issue_api
    page.route(issue_route, lambda route: route.fulfill(
        status=503, json={"error": {"message": "Try saving again."}},
    ) if route.request.method == "PATCH" else route.fallback())
    board_issue.get_by_role("button", name="Save", exact=True).click()
    expect(board_issue.get_by_role("alert")).to_have_text("Try saving again.")
    expect(board_issue.get_by_label("Title", exact=True)).to_have_value("Prepare updated notes")
    page.unroute(issue_route)
    with page.expect_response(lambda r: r.request.method == "PATCH" and r.url.endswith(issue_api)) as update:
        board_issue.get_by_role("button", name="Save", exact=True).click()
    assert update.value.ok
    saved_fields = update.value.request.post_data_json
    assert saved_fields == {
        "title": "Prepare updated notes", "description": "<p>Release details</p>",
        "priority": "High", "labels": sorted([label_id] + [label["id"] for label in original["labels"]]),
    }, saved_fields
    expect(board_issue.get_by_role("heading", name="Prepare updated notes")).to_be_visible()
    expect(board_issue.get_by_text("Release details", exact=True)).to_be_visible()
    expect(board_issue.get_by_role("combobox")).to_have_count(0)

    board_issue.get_by_role("button", name="Edit issue").click()
    board_issue.get_by_role("button", name="Close dialog").click()
    expect(board_issue.get_by_role("button", name="Edit issue")).to_be_visible()
    board_issue.get_by_role("button", name="Close dialog").click()
    card.click()
    expect(board_issue.get_by_role("button", name="Edit issue")).to_be_visible()
    expect(board_issue.get_by_role("combobox")).to_have_count(0)
    board_issue.get_by_role("button", name="Close dialog").click()
    for width in (390, 1280):
        page.set_viewport_size({"width": width, "height": 800})
        check_settings_tabs(page)
    for scheme in ("light", "dark"):
        page.emulate_media(color_scheme=scheme)
        for width in (390, 1280):
            page.set_viewport_size({"width": width, "height": 800})
            for path in ("/settings?view=workflow", "/settings?section=History"):
                page.goto(path)
                heading = "Revision history" if "History" in path else "Pilot workflow"
                expect(page.get_by_role("heading", name=heading)).to_be_visible()
                assert page.locator("main").evaluate("el => el.scrollWidth <= el.clientWidth + 1")
            page.keyboard.press("Control+k")
            dialog = page.get_by_role("dialog")
            expect(dialog).to_be_visible()
            dialog.get_by_role("textbox").press("ArrowDown")
            expect(dialog.locator("button:focus")).to_have_count(1)
            page.keyboard.press("Escape")
    response = api.post(base + "/projects", data={"name": "Support", "project_key": "SUP"})
    assert response.ok, response.text()
    support = response.json()
    support_todo = next(status["id"] for status in support["statuses"] if status["category"] == "Todo")
    support_todo_name = next(status["name"] for status in support["statuses"] if status["id"] == support_todo)
    support_done = next(status["id"] for status in support["statuses"] if status["category"] == "Done")
    response = api.post(f"/api/v1/projects/{support['id']}/issues", data={
        "title": "Triage support queue", "status_id": support_todo, "assignee_id": ada["id"],
    })
    assert response.ok, response.text()
    support_issue_id = response.json()["id"]
    page.goto("/dashboard")
    sidebar = page.get_by_role("complementary", name="Workspace sidebar")
    expect(sidebar.get_by_label("Active project")).to_have_value(project["id"])
    sidebar.get_by_role("link", name="My Work").click()
    expect(page.get_by_role("heading", name="My Work")).to_be_visible()
    assignments = page.get_by_role("region", name="Open assignments")
    expect(assignments.get_by_role("button", name="PILOT-2", exact=False)).to_be_visible()
    expect(assignments.get_by_role("button", name="PILOT-1", exact=False)).to_have_count(0)
    support_issue = assignments.get_by_role("button", name="SUP-1", exact=False)
    support_issue.click()
    issue = page.get_by_role("dialog", name="SUP-1", exact=True)
    expect(issue).to_be_visible()
    issue.get_by_role("button", name="Edit issue").click()
    status_select = issue.get_by_role("combobox", name="Status", exact=True)
    expect(status_select).to_have_value(support_todo)
    expect(status_select.locator(f'option[value="{support_done}"]')).to_have_count(1)
    page.keyboard.press("Escape")
    expect(issue.get_by_role("button", name="Edit issue")).to_be_visible()
    page.keyboard.press("Escape")
    expect(issue).not_to_be_visible()
    expect(sidebar.get_by_label("Active project")).to_have_value(project["id"])
    support_issue.press("Enter")
    expect(issue).to_be_visible()
    expect(issue.locator("dd").get_by_text(support_todo_name, exact=True)).to_be_visible()

    owner.grant_permissions(["clipboard-read", "clipboard-write"], origin=ORIGIN)
    issue.get_by_role("button", name="Copy issue link").click()
    issue_url = f"{ORIGIN}/issues/{support_issue_id}"
    expect(page.get_by_text("Issue link copied")).to_be_visible()
    assert page.evaluate("navigator.clipboard.readText()") == issue_url
    page.goto(issue_url)
    expect(issue).to_be_visible()
    expect(issue.locator("dd").get_by_text(support_todo_name, exact=True)).to_be_visible()
    page.reload()
    expect(issue).to_be_visible()
    page.goto(f"/kanban?project={support['id']}&issue={support_issue_id}")
    expect(page).to_have_url(issue_url)
    expect(issue).to_be_visible()
    issue.get_by_role("button", name="Close dialog").click()
    expect(page).to_have_url(ORIGIN + "/kanban")
    page.get_by_role("button", name="Search issues", exact=True).click()
    page.get_by_role("textbox", name="Search workspace").fill("SUP-1")
    expect(page).to_have_url(issue_url)
    expect(issue).to_be_visible()

    signed_out = browser.new_context(base_url=ORIGIN)
    member_page = signed_out.new_page()
    member_workspace = next(workspace["id"] for workspace in member.request.get("/api/v1/workspaces").json()
                            if workspace["id"] != ws)
    member_page.add_init_script(f"localStorage.setItem('rusttrack-active-workspace', {json.dumps(member_workspace)});")
    member_page.goto(issue_url)
    expect(member_page).to_have_url(ORIGIN + "/login")
    member_page.get_by_label("Email").fill(email)
    member_page.locator("input[type=password]").fill(password)
    member_page.get_by_role("button", name="Sign In", exact=True).click()
    expect(member_page).to_have_url(issue_url)
    expect(member_page.get_by_role("dialog", name="SUP-1", exact=True)).to_be_visible()
    expect(member_page.get_by_role("dialog").locator("dd").get_by_text(support_todo_name, exact=True)).to_be_visible()

    outsider = browser.new_context(base_url=ORIGIN)
    account(outsider, "Outside the workspace")
    outsider_page = outsider.new_page()
    outsider_page.goto(issue_url)
    expect(outsider_page.get_by_role("alert")).to_contain_text("This issue is unavailable")
    expect(outsider_page.get_by_role("dialog")).to_have_count(0)
    browser.close()
