import { ArrowLeft } from "lucide-react";
import { parseAsString, useQueryState } from "nuqs";
import { useEffect, useId, useState } from "react";
import { Link } from "react-router-dom";
import {
  ActionToast,
  Badge,
  Button,
  ErrorNotice,
  LoadingRows,
  NotFound,
  OfflineNotice,
  PageHeader,
  QueryState,
  formatNumber,
  parseServerDatetime,
  useBoot,
  useDisplayStore,
  useSession,
  type Toast,
  type UiError,
} from "@vet/ui";
import {
  DESIGN_FEATURE,
  useDesignBoardOptions,
} from "../../lib/design-board-api";
import {
  DESIGN_REQUEST_PARAM,
  REASON_LABEL,
  STATUS_LABEL,
  useClaimDesignRequest,
  useDesignRequestWork,
} from "../../lib/design-request-api";
import type {
  DesignRequestCard,
  DesignRequestStatus,
  DesignRequestWork,
} from "../../types/design-request";

const TOAST_MS = 6000;
const HOUR_MS = 3_600_000;
const DAY_MS = 24 * HOUR_MS;

const TONE: Record<
  DesignRequestStatus,
  "info" | "review" | "attention" | "success" | "neutral" | "blocked"
> = {
  Open: "info",
  Claimed: "review",
  Submitted: "attention",
  Accepted: "success",
  Returned: "blocked",
  Cancelled: "neutral",
};

const errorText = (error: UiError): string => error.detail || error.title;

/** How long ago the request was made, in the largest whole unit: "dưới 1 giờ", "5 giờ", "3 ngày". */
export function ageText(
  since: string | null,
  now: Date = new Date(),
): string | null {
  if (!since) return null;
  const ms = Math.max(0, now.getTime() - parseServerDatetime(since).getTime());
  if (ms >= DAY_MS) return `${formatNumber(Math.floor(ms / DAY_MS))} ngày`;
  return ms < HOUR_MS
    ? "dưới 1 giờ"
    : `${formatNumber(Math.floor(ms / HOUR_MS))} giờ`;
}

export function DesignRequests() {
  const boot = useBoot();
  if (!boot.data)
    return boot.error ? (
      <ErrorNotice error={boot.error} />
    ) : boot.offline ? (
      <OfflineNotice onRetry={boot.reload} />
    ) : (
      <LoadingRows rows={6} />
    );
  // The server serves `to_design` to designers only (`design_request.work`): the same people who hold this feature.
  if (!boot.data.user.features.includes(DESIGN_FEATURE.work))
    return <NotFound />;
  return <RequestsScreen />;
}

function RequestsScreen() {
  const session = useSession();
  const work = useDesignRequestWork();
  const claim = useClaimDesignRequest();
  // The row sets the link of the request; the shell shows its sheet over this screen and removes the link on close.
  const [, setRequest] = useQueryState(
    DESIGN_REQUEST_PARAM,
    parseAsString.withOptions({ history: "replace" }),
  );
  const [toast, setToast] = useState<Toast | null>(null);

  useEffect(() => {
    if (!toast) return;
    const timer = setTimeout(
      () => setToast((current) => (current?.id === toast.id ? null : current)),
      TOAST_MS,
    );
    return () => clearTimeout(timer);
  }, [toast]);

  const say = (text: string) => setToast({ id: Date.now(), text });
  const take = async (card: DesignRequestCard) => {
    try {
      await claim.run({ request: card.name });
      say(`Đã nhận yêu cầu ${card.design} · ${card.placement}`);
    } catch (error) {
      say(errorText(error as UiError));
    }
    work.reload();
  };

  return (
    <div className="flex min-w-0 flex-col gap-4">
      <Button variant="ghost" size="touch" className="-ml-3 -mb-3 self-start" asChild>
        <Link to="/design/requests">
          <ArrowLeft className="size-4" aria-hidden />
          Yêu cầu thiết kế
        </Link>
      </Button>
      <PageHeader
        title="Yêu cầu kiểu cũ"
        subtitle={work.data ? summary(work.data, session.user) || undefined : undefined}
      />
      <QueryState query={work} rows={5}>
        {(data) => (
          <Lists
            data={data}
            busy={claim.busy}
            onOpen={(request) => void setRequest(request)}
            onClaim={take}
          />
        )}
      </QueryState>
      <ActionToast
        toast={toast}
        onNext={() => setToast(null)}
        onClose={() => setToast(null)}
      />
    </div>
  );
}

/** "1 tôi đang vẽ · 2 chờ nhận": what the heads of the lists do not count, without the parts that are none. */
function summary(data: DesignRequestWork, user: string): string {
  const drawing = data.to_design.filter(
    (card) => card.designer === user && card.status === "Claimed",
  ).length;
  const waiting = data.to_design.filter(
    (card) => card.status === "Open",
  ).length;
  return [
    drawing ? `${formatNumber(drawing)} tôi đang vẽ` : null,
    waiting ? `${formatNumber(waiting)} chờ nhận` : null,
  ]
    .filter(Boolean)
    .join(" · ");
}

function Lists({
  data,
  busy,
  onOpen,
  onClaim,
}: {
  data: DesignRequestWork;
  busy: boolean;
  onOpen: (request: string) => void;
  onClaim: (card: DesignRequestCard) => void;
}) {
  if (data.to_design.length + data.mine.length === 0) {
    return (
      <p className="m-0 rounded-card border border-divider p-4 text-[13px] text-muted">
        Chưa có yêu cầu nào.
      </p>
    );
  }
  return (
    <>
      {data.to_design.length ? (
        <Section
          title="Cần làm"
          cards={data.to_design}
          busy={busy}
          onOpen={onOpen}
          onClaim={onClaim}
        />
      ) : null}
      {data.mine.length ? (
        <Section
          title="Tôi đã giao"
          cards={data.mine}
          busy={busy}
          onOpen={onOpen}
        />
      ) : null}
    </>
  );
}

function Section({
  title,
  cards,
  busy,
  onOpen,
  onClaim,
}: {
  title: string;
  cards: DesignRequestCard[];
  busy: boolean;
  onOpen: (request: string) => void;
  onClaim?: (card: DesignRequestCard) => void;
}) {
  return (
    <section aria-label={title} className="flex flex-col gap-2">
      <h2 className="m-0 text-[14px] font-semibold">
        {title}{" "}
        <span className="font-normal text-muted tabular-nums">
          {formatNumber(cards.length)}
        </span>
      </h2>
      <ul className="m-0 flex list-none flex-col gap-2 p-0">
        {cards.map((card) => (
          <li key={card.name}>
            <RequestRow
              card={card}
              busy={busy}
              onOpen={onOpen}
              onClaim={onClaim}
            />
          </li>
        ))}
      </ul>
    </section>
  );
}

/** One request: the row opens its sheet; "Nhận" (only on one nobody has taken) is a button beside it, never inside it. */
function RequestRow({
  card,
  busy,
  onOpen,
  onClaim,
}: {
  card: DesignRequestCard;
  busy: boolean;
  onOpen: (request: string) => void;
  onClaim?: (card: DesignRequestCard) => void;
}) {
  const store = useDisplayStore();
  const session = useSession();
  const options = useDesignBoardOptions(true);
  const age = ageText(card.requested_at);
  const designer =
    card.designer === session.user
      ? "tôi vẽ"
      : options.data?.designers.find((one) => one.name === card.designer)
          ?.full_name || "";
  const item = [card.sku, card.variant].filter(Boolean).join(" · ");
  const detail = useId();
  return (
    <div className="flex flex-wrap items-center gap-2 rounded-card border border-line bg-surface p-2 transition-[border-color] duration-150 ease-out hover:border-line-strong">
      <button
        type="button"
        aria-label={`Mở yêu cầu ${card.design} · ${card.placement}`}
        aria-describedby={detail}
        onClick={() => onOpen(card.name)}
        className="flex min-w-0 flex-[1_1_320px] items-center gap-3 rounded-control p-1 text-left"
      >
        <span
          aria-hidden
          className="block size-12 flex-none overflow-hidden rounded-[6px] border border-line bg-app"
        >
          {card.picture ? (
            <img
              src={card.picture.url}
              alt=""
              loading="lazy"
              referrerPolicy="no-referrer"
              className="size-full object-contain"
            />
          ) : null}
        </span>
        <span className="flex min-w-0 flex-1 flex-col gap-0.5 text-[12.5px]">
          <span className="text-[13.5px] font-medium [overflow-wrap:anywhere]">
            {card.design} · {card.placement}
          </span>
          <span id={detail} className="contents">
            <span className="flex flex-wrap items-center gap-x-1.5 gap-y-0.5 text-muted">
              {card.store ? (
                <Badge tone="line">{store(card.store)}</Badge>
              ) : null}
              <span className="font-mono [overflow-wrap:anywhere]">
                {item || "Không có thông tin mặt hàng"}
              </span>
            </span>
            <span className="flex flex-wrap gap-x-1.5 text-muted">
              <span>{REASON_LABEL[card.reason]}</span>
              {age ? <span>· {age} trước</span> : null}
              {designer ? <span>· {designer}</span> : null}
            </span>
          </span>
        </span>
      </button>
      <span className="flex flex-none items-center gap-2 pl-1">
        <Badge tone={TONE[card.status]}>{STATUS_LABEL[card.status]}</Badge>
        {onClaim && card.status === "Open" ? (
          <Button
            size="touch"
            variant="primary"
            disabled={busy}
            onClick={() => onClaim(card)}
          >
            Nhận
          </Button>
        ) : null}
      </span>
    </div>
  );
}
