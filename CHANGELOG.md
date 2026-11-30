# Changelog

All notable changes to Kanbrix will be documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.0.0/),
and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [0.2.0] - 2026-12-01

### Added

- Ticket development tools with copyable Git commands, coding-tool setup, story points, estimates, and automation history.
- Built-in ticket timers with persistent time logs.
- Project docs with version history, shareable links, and member mentions.
- In-app mention notifications that open the relevant ticket, comment, or document.
- Workspace invitations and workspace and profile avatars.

### Changed

- My Work and Settings use the available workspace width.
- The default theme uses blue accents in light and dark modes.
- The browser tab title follows the selected project, and chart tooltips follow the app font setting.
- Desktop form controls use a compact height, with larger touch targets on touchscreens.

### Fixed

- Toast notifications stay visible and dismissible above dialogs.

## [0.1.0] - 2026-11-23

### Added
- Modular monolith backend architecture using Axum and Tokio.
- Database schema and migrations covering workspaces, projects, issues, comments, sprints, and activity logs.
- Multi-tenant workspace isolation on all database queries.
- Argon2id password hashing and server-side session authentication with secure cookies.
- React + TypeScript + Vite frontend with Tailwind CSS and accessible component library.
- Interactive Kanban board with drag-and-drop support and persistent ordering.
- Issue management (Task, Bug, Story, Epic) with status transitions and comments.
- Sprint planning and backlog management.
- Workspace switcher, project directory, and responsive modern dashboard.
- Docker Compose configuration for development and deployment.
- Complete documentation suite and GitHub Actions CI workflow.
