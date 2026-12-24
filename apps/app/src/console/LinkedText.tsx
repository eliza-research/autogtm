import { Fragment } from "react";
import { INLINE_LINK_CLASS, type LinkContext, tokenizeLinks } from "./link-helpers.ts";

export function CloseIcon({ className = "size-4" }: { className?: string }) {
  return (
    <svg
      viewBox="0 0 16 16"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.6"
      strokeLinecap="round"
      aria-hidden="true"
      className={className}
    >
      <path d="M4 4l8 8M12 4l-8 8" />
    </svg>
  );
}

export function LinkedText({
  text,
  context,
  className,
}: {
  text: string;
  context?: LinkContext;
  className?: string;
}) {
  const segments = tokenizeLinks(text, context);
  const cls = className ? `${className} [overflow-wrap:anywhere]` : "[overflow-wrap:anywhere]";

  return (
    <span className={cls}>
      {segments.map((seg) =>
        seg.href ? (
          <Fragment key={seg.key}>
            <a
              href={seg.href}
              target={seg.external ? "_blank" : undefined}
              rel={seg.external ? "noopener noreferrer" : undefined}
              title={seg.href}
              className={`break-all ${INLINE_LINK_CLASS}`}
            >
              {seg.label ?? seg.text}
            </a>
            {seg.trailing}
          </Fragment>
        ) : (
          <Fragment key={seg.key}>{seg.text}</Fragment>
        ),
      )}
    </span>
  );
}
