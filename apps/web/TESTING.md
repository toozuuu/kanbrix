# Testing in Kanbrix

This document describes the testing infrastructure for the Kanbrix frontend.

## Test Framework

- **Framework**: Vitest
- **DOM Testing**: @testing-library/react + @testing-library/jest-dom
- **Environment**: jsdom

## Running Tests & Linting

```bash
# Run all tests
npm run test

# Run tests in watch mode (UI)
npm run test:ui

# Run tests with coverage
npm run test:coverage

# Type-check and run Biome zero-warning lint (v1.5.0 enforces 0 errors, 0 warnings)
npm run lint
```

## Test Structure

```
src/
├── components/
│   ├── SshKeysPanel.test.tsx
│   ├── issues/
│   │   ├── AssigneePicker.test.tsx
│   │   ├── Attachments.test.tsx
│   │   └── ...
│   ├── kanban/
│   │   └── IssueList.test.tsx
│   ├── realtime/
│   └── ui/
│       ├── DateField.test.tsx
│       ├── SelectBox.test.tsx
│       ├── Toast.test.tsx
│       └── useDropdownDisclosure.test.tsx
├── context/
│   └── useLiveBoard.test.tsx
└── setupTests.ts
```

## Setup File

`src/setupTests.ts` is automatically loaded before tests and includes:
- jest-dom extensions for better DOM assertions
- `Range.prototype.getClientRects` / `getBoundingClientRect` shims for ProseMirror/TipTap
- `HTMLDialogElement.prototype.showModal` / `close` shims for native `<dialog>` modals in jsdom

## Writing Tests

### Component Tests

```tsx
// @vitest-environment jsdom
import { describe, it, expect, vi } from "vitest";
import { render, screen } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";

function TestWrapper({
  client,
  children,
}: {
  client: QueryClient;
  children: React.ReactNode;
}) {
  return <QueryClientProvider client={client}>{children}</QueryClientProvider>;
}

describe("MyComponent", () => {
  it("renders correctly", () => {
    const queryClient = new QueryClient();
    render(
      <TestWrapper client={queryClient}>
        <MyComponent />
      </TestWrapper>,
    );
    expect(screen.getByText(/expected text/i)).toBeTruthy();
  });
});
```

> **Note (Biome v1.3.0):** Define wrapper components at module scope (rather than nested inside `describe`/`it` blocks) and avoid `any` casts so `npm run lint` stays at 0 warnings.

### Mocking API Calls

```tsx
import { apiHooks } from "../../lib/generated-api";

// Mock useQuery
vi.spyOn(apiHooks, "useQuery").mockReturnValue({
  data: mockData,
  isError: false,
  isPending: false,
  isFetching: false,
  refetch: vi.fn(),
} as any);
```

### WebSocket Tests

```tsx
// Mock WebSocket
class FakeWebSocket {
  onmessage: ((ev: MessageEvent) => void) | null = null;
  onclose: ((ev: CloseEvent) => void) | null = null;
  close = vi.fn();
  constructor(url: string) {
    // capture url for assertions
  }
}

vi.stubGlobal("WebSocket", FakeWebSocket);
```

## API Client Generation

TypeScript types are generated from the OpenAPI schema using:

```bash
# Run the API generation (requires backend running)
npm run generate:api

# Or from local OpenAPI file:
npm run generate:api ./path/to/openapi.json
```

The generated types are in `src/lib/api-schema.d.ts` and used by:
- `src/lib/generated-api.ts` - Type-safe API hooks via openapi-react-query
- `src/components/**/*.tsx` - All API-consuming components