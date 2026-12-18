import * as React from "react";
import { AlertTriangle, Inbox, Loader2 } from "lucide-react";

import { cn } from "@/lib/utils";

type StateTone = "neutral" | "info" | "warning" | "danger";

type BaseStateProps = {
  title: string;
  description?: string;
  action?: React.ReactNode;
  compact?: boolean;
  className?: string;
};

/**
 * `detail` is the secondary register: everything true but not addressed to the
 * reader of `title`/`description`. It renders below the description, inside the
 * same text column, so a collapsed disclosure there reads as a footnote to the
 * sentence rather than as a second notice. `ReadFailureNotice` is what puts the
 * database's own words there.
 */
export function StateBlock({
  icon,
  title,
  description,
  detail,
  action,
  compact = false,
  className,
  tone = "neutral",
  titleAs: Title = "p",
  testId,
}: BaseStateProps & {
  icon?: React.ReactNode;
  tone?: StateTone;
  titleAs?: "p" | "h1" | "h2" | "h3";
  detail?: React.ReactNode;
  testId?: string;
}) {
  const toneClasses = {
    neutral: {
      container: "border-border/80 bg-muted/35 text-foreground",
      icon: "border-border/70 bg-background text-muted-foreground",
      description: "text-muted-foreground",
      role: "status",
    },
    info: {
      container: "border-sky-500/35 bg-sky-500/10 text-sky-950 dark:text-sky-100",
      icon: "border-sky-500/30 bg-sky-500/10 text-sky-700 dark:text-sky-200",
      description: "text-sky-800/90 dark:text-sky-100/85",
      role: "status",
    },
    warning: {
      container: "border-amber-400/45 bg-amber-400/10 text-amber-950 dark:text-amber-100",
      icon: "border-amber-400/35 bg-amber-400/10 text-amber-700 dark:text-amber-200",
      description: "text-amber-800/90 dark:text-amber-100/85",
      role: "status",
    },
    danger: {
      container: "border-destructive/40 bg-destructive/10 text-destructive",
      icon: "border-destructive/35 bg-destructive/10 text-destructive",
      description: "text-destructive/90",
      role: "alert",
    },
  } satisfies Record<StateTone, { container: string; icon: string; description: string; role: "status" | "alert" }>;

  const styles = toneClasses[tone];
  const resolvedIcon =
    icon ??
    (tone === "danger" || tone === "warning" ? (
      <AlertTriangle className="h-4 w-4" />
    ) : tone === "info" ? (
      <Loader2 className="h-4 w-4" />
    ) : (
      <Inbox className="h-4 w-4" />
    ));

  return (
    <div
      className={cn(
        "rounded-[0.5rem] border px-4 py-3",
        styles.container,
        compact ? "space-y-1.5" : "space-y-2.5",
        className
      )}
      role={styles.role}
      data-testid={testId}
    >
      <div className="flex items-start gap-3">
        <span
          className={cn(
            "mt-0.5 inline-flex h-7 w-7 shrink-0 items-center justify-center border",
            styles.icon
          )}
        >
          {resolvedIcon}
        </span>

        <div className="min-w-0 space-y-1">
          <Title className={cn("font-semibold tracking-tight", Title === "h1" ? "text-2xl" : compact ? "text-sm" : "text-base")}>{title}</Title>
          {description ? <p className={cn(compact ? "text-xs" : "text-sm", styles.description)}>{description}</p> : null}
          {detail ? <div className={cn("pt-0.5", styles.description)}>{detail}</div> : null}
        </div>
      </div>

      {action ? <div className="pt-0.5">{action}</div> : null}
    </div>
  );
}

type LoadingStateProps = {
  label?: string;
  description?: string;
  compact?: boolean;
  className?: string;
};

export function LoadingState({
  label = "Loading",
  description,
  compact = false,
  className,
}: LoadingStateProps) {
  return (
    <StateBlock
      icon={<Loader2 className="h-4 w-4 animate-spin" />}
      title={label}
      description={description}
      compact={compact}
      className={className}
    />
  );
}

export function EmptyState({ title, description, action, compact = false, className }: BaseStateProps) {
  return (
    <StateBlock
      icon={<Inbox className="h-4 w-4" />}
      title={title}
      description={description}
      action={action}
      compact={compact}
      className={className}
    />
  );
}

export function ErrorState({ title, description, action, compact = false, className }: BaseStateProps) {
  return (
    <StateBlock
      icon={<AlertTriangle className="h-4 w-4" />}
      title={title}
      description={description}
      action={action}
      compact={compact}
      className={className}
      tone="danger"
    />
  );
}
