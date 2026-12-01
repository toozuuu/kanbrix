// @vitest-environment jsdom
import { describe, it, expect, afterEach, vi, beforeEach, beforeAll } from "vitest";
import { cleanup, render, screen, fireEvent, waitFor } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { Attachments } from "./Attachments";
import { request } from "../../lib/api";
import { apiHooks } from "../../lib/generated-api";

vi.mock("../../lib/api", () => ({ request: vi.fn() }));
vi.mock("../ui/Toast", () => ({ useToast: () => ({ toast: vi.fn() }) }));

beforeAll(() => {
  HTMLDialogElement.prototype.showModal = function () { this.open = true; };
  HTMLDialogElement.prototype.close = function () { this.open = false; };
});

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

describe("Attachments component", () => {
  const queryClient = new QueryClient();

  const wrapper = ({ children }: { children: React.ReactNode }) => (
    <QueryClientProvider client={queryClient}>{children}</QueryClientProvider>
  );

  beforeEach(() => {
    vi.spyOn(apiHooks, "useQuery").mockReturnValue({
      data: [],
      isError: false,
      isPending: false,
      isFetching: false,
      refetch: vi.fn(),
    } as any);
  });

  it("renders upload area with correct instructions", () => {
    render(<Attachments issue="test-issue-id" />, { wrapper });

    expect(screen.getByText(/drop files here or click to browse/i)).toBeTruthy();
    expect(screen.getByText(/100 MiB each/i)).toBeTruthy();
  });

  it("shows no attachments message when empty", () => {
    render(<Attachments issue="test-issue-id" />, { wrapper });

    expect(screen.getByText(/no attachments yet/i)).toBeTruthy();
  });

  it("displays attachments list when files exist", async () => {
    const mockAttachments = [
      { id: "1", filename: "document.pdf", size: 1024 },
      { id: "2", filename: "image.png", size: 2048 },
    ];

    vi.spyOn(apiHooks, "useQuery").mockReturnValue({
      data: mockAttachments,
      isError: false,
      isPending: false,
      isFetching: false,
      refetch: vi.fn(),
    } as any);

    render(<Attachments issue="test-issue-id" />, { wrapper });

    await waitFor(() => {
      expect(screen.getByText("document.pdf")).toBeTruthy();
      expect(screen.getByText("image.png")).toBeTruthy();
    });
  });

  it("formats file sizes correctly", async () => {
    const mockAttachments = [
      { id: "1", filename: "small.txt", size: 500 },
      { id: "2", filename: "larger.pdf", size: 2048 },
      { id: "3", filename: "large.zip", size: 2 * 1024 * 1024 },
    ];

    vi.spyOn(apiHooks, "useQuery").mockReturnValue({
      data: mockAttachments,
      isError: false,
      isPending: false,
      isFetching: false,
      refetch: vi.fn(),
    } as any);

    render(<Attachments issue="test-issue-id" />, { wrapper });

    await waitFor(() => {
      expect(screen.getByText(/500 B/)).toBeTruthy();
      expect(screen.getByText(/2\.0 KiB/)).toBeTruthy();
      expect(screen.getByText(/2.0 MiB/)).toBeTruthy();
    });
  });

  it("shows retry button on error", () => {
    vi.spyOn(apiHooks, "useQuery").mockReturnValue({
      data: null,
      isError: true,
      isPending: false,
      isFetching: false,
      refetch: vi.fn(),
    } as any);

    render(<Attachments issue="test-issue-id" />, { wrapper });

    expect(screen.getByText(/retry/i)).toBeTruthy();
  });

  it("handles file selection via input", async () => {
    const mockFiles = [
      new File(["test content"], "test.txt", { type: "text/plain" }),
    ];

    vi.spyOn(apiHooks, "useQuery").mockReturnValue({
      data: [],
      isError: false,
      isPending: false,
      isFetching: false,
      refetch: vi.fn(),
    } as any);

    render(<Attachments issue="test-issue-id" />, { wrapper });

    const fileInput = screen.getByLabelText(/drop files here/i);
    fireEvent.change(fileInput, { target: { files: mockFiles } });
    await waitFor(() => expect(request).toHaveBeenCalledWith(
      "/issues/test-issue-id/attachments", {method: "POST", body: expect.any(FormData)}
    ));
  });

  it("hides remove controls while read-only", async () => {
    vi.spyOn(apiHooks, "useQuery").mockReturnValue({
      data: [{ id: "1", filename: "document.pdf", size: 1024, content_type: "application/pdf" }],
      isError: false,
      isPending: false,
      isFetching: false,
      refetch: vi.fn(),
    } as any);

    render(<Attachments issue="test-issue-id" readOnly />, { wrapper });

    expect(screen.getByText("document.pdf")).toBeTruthy();
    expect(screen.queryByRole("button", { name: /remove document\.pdf/i })).toBeNull();
    expect(screen.getByRole("button", { name: /preview document\.pdf/i })).toBeTruthy();
  });

  it("offers preview for uploaded videos", () => {
    vi.spyOn(apiHooks, "useQuery").mockReturnValue({
      data: [{ id: "vid-1", filename: "demo.mp4", size: 8 * 1024 * 1024, content_type: "video/mp4" }],
      isError: false,
      isPending: false,
      isFetching: false,
      refetch: vi.fn(),
    } as any);

    render(<Attachments issue="test-issue-id" readOnly />, { wrapper });

    expect(screen.getByText("demo.mp4")).toBeTruthy();
    expect(screen.getByRole("button", { name: /preview demo\.mp4/i })).toBeTruthy();
  });

  it("opens an image preview from the attachment list", async () => {
    vi.spyOn(apiHooks, "useQuery").mockReturnValue({
      data: [{ id: "img-1", filename: "shot.png", size: 2048, content_type: "image/png" }],
      isError: false,
      isPending: false,
      isFetching: false,
      refetch: vi.fn(),
    } as any);
    const blobUrl = "blob:http://localhost/preview-shot";
    Object.defineProperty(URL, "createObjectURL", {
      configurable: true,
      writable: true,
      value: vi.fn(() => blobUrl),
    });
    Object.defineProperty(URL, "revokeObjectURL", {
      configurable: true,
      writable: true,
      value: vi.fn(),
    });
    vi.stubGlobal(
      "fetch",
      vi.fn().mockResolvedValue({
        ok: true,
        blob: async () => new Blob(["png"], { type: "image/png" }),
      }),
    );

    render(<Attachments issue="test-issue-id" readOnly />, { wrapper });

    fireEvent.click(screen.getByRole("button", { name: "Preview shot.png" }));
    expect(screen.getByRole("heading", { name: "shot.png" })).toBeTruthy();
    await waitFor(() => {
      expect(screen.getByRole("img", { name: "shot.png" })).toHaveAttribute("src", blobUrl);
    });
    expect(fetch).toHaveBeenCalledWith(
      "/api/v1/issues/test-issue-id/attachments/img-1?inline=true",
      { credentials: "include" },
    );
  });

  it("does not offer preview for SVG or HTML attachments", async () => {
    vi.spyOn(apiHooks, "useQuery").mockReturnValue({
      data: [
        { id: "svg-1", filename: "icon.svg", size: 120, content_type: "image/svg+xml" },
        { id: "html-1", filename: "note.html", size: 80, content_type: "text/html" },
      ],
      isError: false,
      isPending: false,
      isFetching: false,
      refetch: vi.fn(),
    } as any);

    render(<Attachments issue="test-issue-id" readOnly />, { wrapper });

    expect(screen.queryByRole("button", { name: /preview icon\.svg/i })).toBeNull();
    expect(screen.queryByRole("button", { name: /preview note\.html/i })).toBeNull();
    expect(screen.getByRole("link", { name: /download icon\.svg/i })).toHaveAttribute(
      "href",
      "/api/v1/issues/test-issue-id/attachments/svg-1",
    );
    expect(screen.getByRole("link", { name: /download note\.html/i })).toHaveAttribute(
      "href",
      "/api/v1/issues/test-issue-id/attachments/html-1",
    );
  });

  it("removes an attachment after confirmation while editing", async () => {
    const refetch = vi.fn();
    vi.spyOn(apiHooks, "useQuery").mockReturnValue({
      data: [{ id: "att-1", filename: "document.pdf", size: 1024, content_type: "application/pdf" }],
      isError: false,
      isPending: false,
      isFetching: false,
      refetch,
    } as any);
    vi.mocked(request).mockResolvedValueOnce({} as never);

    render(<Attachments issue="test-issue-id" />, { wrapper });

    fireEvent.click(screen.getByRole("button", { name: /remove document\.pdf/i }));
    fireEvent.click(screen.getByRole("button", { name: "Remove attachment" }));

    await waitFor(() => {
      expect(request).toHaveBeenCalledWith("/issues/test-issue-id/attachments/att-1", { method: "DELETE" });
      expect(refetch).toHaveBeenCalled();
    });
  });

  it("renders markdown attachment preview as formatted markdown", async () => {
    vi.spyOn(apiHooks, "useQuery").mockReturnValue({
      data: [{ id: "md-1", filename: "notes.md", size: 64, content_type: "text/plain" }],
      isError: false,
      isPending: false,
      isFetching: false,
      refetch: vi.fn(),
    } as any);
    vi.stubGlobal(
      "fetch",
      vi.fn().mockResolvedValue({
        ok: true,
        text: async () => "# Release Notes\n\n| Item | Status |\n| --- | --- |\n| API | Ready |",
      }),
    );

    render(<Attachments issue="test-issue-id" readOnly />, { wrapper });

    fireEvent.click(screen.getByRole("button", { name: "Preview notes.md" }));
    expect(await screen.findByRole("heading", { name: "Release Notes" })).toBeTruthy();
    expect(screen.getByRole("table")).toBeTruthy();
  });

  it("renders pdf attachment preview in an unsandboxed iframe so browser PDF viewer can load", async () => {
    vi.spyOn(apiHooks, "useQuery").mockReturnValue({
      data: [{ id: "pdf-1", filename: "spec.pdf", size: 4096, content_type: "application/pdf" }],
      isError: false,
      isPending: false,
      isFetching: false,
      refetch: vi.fn(),
    } as any);
    const blobUrl = "blob:http://localhost/preview-spec";
    Object.defineProperty(URL, "createObjectURL", {
      configurable: true,
      writable: true,
      value: vi.fn(() => blobUrl),
    });
    Object.defineProperty(URL, "revokeObjectURL", {
      configurable: true,
      writable: true,
      value: vi.fn(),
    });
    vi.stubGlobal(
      "fetch",
      vi.fn().mockResolvedValue({
        ok: true,
        blob: async () => new Blob(["%PDF-1.4"], { type: "application/pdf" }),
      }),
    );

    render(<Attachments issue="test-issue-id" readOnly />, { wrapper });

    fireEvent.click(screen.getByRole("button", { name: "Preview spec.pdf" }));
    const frame = await screen.findByTitle("spec.pdf");
    expect(frame).toHaveAttribute("src", blobUrl);
    expect(frame).not.toHaveAttribute("sandbox");
  });
});