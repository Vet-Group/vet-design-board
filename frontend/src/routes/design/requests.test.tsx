// @vitest-environment jsdom
import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { NuqsAdapter } from "nuqs/adapters/react-router/v7";
import { BrowserRouter, Route, Routes } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { SessionProvider, type Query } from "@vet/ui";
import {
  bootOf,
  bootState,
  mockViewport,
  query,
  settleThenCleanup,
} from "@vet/ui/test-support";
import {
  DESIGNER,
  OTHER_DESIGNER,
  options,
} from "../../test-support/design-board-fixtures";
import type {
  DesignRequestCard,
  DesignRequestWork,
} from "../../types/design-request";
import { ageText, DesignRequests } from "./requests";

const state: { work: Query<DesignRequestWork> } = {
  work: query<DesignRequestWork>(null),
};
const claim = vi.fn();

vi.mock("../../lib/design-request-api", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../lib/design-request-api")>()),
  useDesignRequestWork: () => state.work,
  useClaimDesignRequest: () => ({ run: claim, busy: false }),
}));
vi.mock("@vet/ui-src/lib/frappe-core", async (original) =>
  (await import("@vet/ui/test-support")).withBoot(await original<object>()),
);
vi.mock("../../lib/design-board-api", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../lib/design-board-api")>()),
  useDesignBoardOptions: (enabled: boolean) =>
    query(enabled ? options() : null),
}));

const request = (
  extra: Partial<DesignRequestCard> = {},
): DesignRequestCard => ({
  name: "DRQ-00001",
  design: "TEE-CAT",
  placement: "Front",
  reason: "Missing file",
  status: "Open",
  sku: "TEE-CAT-BLK-M",
  variant: "Black / M",
  store: "E2EDS",
  picture: null,
  designer: null,
  requested_at: null,
  ...extra,
});

const MINE_CLAIMED = request({
  name: "DRQ-00002",
  design: "MUG-DOG",
  status: "Claimed",
  designer: DESIGNER,
});
const OPEN = request({ name: "DRQ-00003", design: "TEE-OWL" });
const OTHER_OPEN = request({
  name: "DRQ-00004",
  design: "TEE-FOX",
  placement: "Back",
});
const ASKED_SUBMITTED = request({
  name: "DRQ-00005",
  design: "CAP-SUN",
  status: "Submitted",
  designer: OTHER_DESIGNER,
});

function renderRequests(
  url = "/design/requests/old",
  features = ["design.board.read", "design.task.work"],
) {
  bootState.boot = bootOf(["VET Designer"], { features });
  bootState.pending = false;
  window.history.pushState({}, "", url);
  return render(
    <BrowserRouter>
      <NuqsAdapter>
        <SessionProvider
          value={{
            user: DESIGNER,
            full_name: "Designer",
            roles: ["VET Designer"],
          }}
        >
          <Routes>
            <Route path="/design/requests/old" element={<DesignRequests />} />
          </Routes>
        </SessionProvider>
      </NuqsAdapter>
    </BrowserRouter>,
  );
}

beforeEach(() => {
  mockViewport(1440);
  bootState.offline = false;
  state.work = query<DesignRequestWork>({
    to_design: [MINE_CLAIMED, OPEN, OTHER_OPEN],
    mine: [ASKED_SUBMITTED],
  });
  claim.mockReset();
  claim.mockResolvedValue({
    name: OPEN.name,
    status: "Claimed",
    design: OPEN.design,
    placement: OPEN.placement,
    designer: DESIGNER,
  });
});
afterEach(settleThenCleanup);

const titles = (section: HTMLElement) =>
  within(section)
    .getAllByRole("button", { name: /^Mở yêu cầu/ })
    .map((one) => one.getAttribute("aria-label"));

describe("DesignRequests", () => {
  it("is not found for a person without the designer feature", () => {
    renderRequests("/design/requests/old", ["design.board.read"]);
    expect(
      screen.queryByRole("heading", { name: "Yêu cầu kiểu cũ" }),
    ).toBeNull();
  });

  it("is named apart from the tasks to claim, and leads back to them", () => {
    renderRequests();
    expect(
      screen.getByRole("heading", { level: 1, name: "Yêu cầu kiểu cũ" }),
    ).toBeTruthy();
    expect(
      screen
        .getByRole("link", { name: "Yêu cầu thiết kế" })
        .getAttribute("href"),
    ).toBe("/design/requests");
  });

  it('says in the header only what the section heads do not count, and lists "Cần làm" before "Tôi đã giao", mine first', () => {
    renderRequests();
    expect(
      screen.getByText(
        "1 tôi đang vẽ · 2 chờ nhận",
      ),
    ).toBeTruthy();
    const headings = screen
      .getAllByRole("heading", { level: 2 })
      .map((heading) => heading.textContent);
    expect(headings).toEqual(["Cần làm 3", "Tôi đã giao 1"]);
    expect(titles(screen.getByRole("region", { name: "Cần làm" }))).toEqual([
      "Mở yêu cầu MUG-DOG · Front",
      "Mở yêu cầu TEE-OWL · Front",
      "Mở yêu cầu TEE-FOX · Back",
    ]);
    const asked = screen.getByRole("region", { name: "Tôi đã giao" });
    expect(within(asked).getByText("Đã nộp, chờ kiểm")).toBeTruthy();
    expect(within(asked).queryByRole("button", { name: "Nhận" })).toBeNull();
  });

  it("shows the item, reason, store and who is drawing on a row", () => {
    renderRequests();
    const row = screen.getByRole("button", {
      name: "Mở yêu cầu MUG-DOG · Front",
    }).parentElement as HTMLElement;
    expect(within(row).getByText("TEE-CAT-BLK-M · Black / M")).toBeTruthy();
    expect(within(row).getByText("Thiếu file")).toBeTruthy();
    expect(within(row).getByText("· tôi vẽ")).toBeTruthy();
    expect(within(row).getByText("Đang vẽ")).toBeTruthy();
  });

  it('hides the "Tôi đã giao" section when there is none', () => {
    state.work = query<DesignRequestWork>({ to_design: [OPEN], mine: [] });
    renderRequests();
    expect(screen.queryByRole("region", { name: "Tôi đã giao" })).toBeNull();
  });

  it('offers "Nhận" on the open ones only and claims through the shared call', async () => {
    renderRequests();
    const claims = screen.getAllByRole("button", { name: "Nhận" });
    expect(claims).toHaveLength(2);
    await userEvent.click(claims[0]!);
    expect(claim).toHaveBeenCalledWith({ request: "DRQ-00003" });
    expect(
      await screen.findByText("Đã nhận yêu cầu TEE-OWL · Front"),
    ).toBeTruthy();
    expect(state.work.reload).toHaveBeenCalled();
  });

  it("says the refusal of a claim and reads the list again", async () => {
    claim.mockRejectedValue({
      title: "Không nhận được",
      detail: "Yêu cầu đã có người nhận.",
    });
    renderRequests();
    await userEvent.click(screen.getAllByRole("button", { name: "Nhận" })[0]!);
    expect(await screen.findByText("Yêu cầu đã có người nhận.")).toBeTruthy();
    expect(state.work.reload).toHaveBeenCalled();
  });

  it("sets the link of the request on a row click, which the shell answers with the sheet, in place of the page entry", async () => {
    renderRequests();
    const length = window.history.length;
    expect(window.location.search).toBe("");
    await userEvent.click(
      screen.getByRole("button", { name: "Mở yêu cầu TEE-FOX · Back" }),
    );
    await vi.waitFor(() =>
      expect(window.location.search).toBe("?design_request=DRQ-00004"),
    );
    expect(window.location.pathname).toBe("/design/requests/old");
    expect(window.history.length).toBe(length);
    const row = screen.getByRole("button", {
      name: "Mở yêu cầu TEE-FOX · Back",
    });
    expect(row.getAttribute("aria-describedby")).toBeTruthy();
  });

  it("says there is nothing in a short line when both lists are empty", () => {
    state.work = query<DesignRequestWork>({ to_design: [], mine: [] });
    renderRequests();
    expect(screen.getByText("Chưa có yêu cầu nào.")).toBeTruthy();
    expect(screen.queryByRole("region")).toBeNull();
  });

  it("shows a loading state, an error with a retry and the offline notice instead of rows", async () => {
    state.work = query<DesignRequestWork>(null, { loading: true });
    const loading = renderRequests();
    expect(screen.getByRole("status", { name: "Đang tải" })).toBeTruthy();
    loading.unmount();
    state.work = query<DesignRequestWork>(null, {
      error: {
        kind: "server",
        title: "Lỗi máy chủ",
        detail: "Thử lại sau.",
        status: 500,
      } as never,
    });
    const failed = renderRequests();
    expect(screen.getByText("Lỗi máy chủ")).toBeTruthy();
    await userEvent.click(screen.getByRole("button", { name: "Thử lại" }));
    expect(state.work.reload).toHaveBeenCalled();
    failed.unmount();
    state.work = query<DesignRequestWork>(null, { offline: true });
    renderRequests();
    expect(screen.getByText("Không có mạng")).toBeTruthy();
  });
});

describe("ageText", () => {
  const now = new Date("2026-12-15T10:00:00+07:00");
  it("counts in the largest whole unit", () => {
    expect(ageText(null, now)).toBeNull();
    expect(ageText("2026-12-15 09:30:00", now)).toBe("dưới 1 giờ");
    expect(ageText("2026-12-15 05:00:00", now)).toBe("5 giờ");
    expect(ageText("2026-12-12 09:00:00", now)).toBe("3 ngày");
  });
});
