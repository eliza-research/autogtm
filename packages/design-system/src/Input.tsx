// spec/app/index.md, "Story: Navigate and operate the unified workspace"
import type { ComponentProps } from "react";

export function Input({ type = "text", autoComplete = "off", ...props }: ComponentProps<"input">) {
  return <input type={type} autoComplete={autoComplete} {...props} />;
}

// spec/app/index.md, "Story: Navigate and operate the unified workspace"
export function Textarea({ autoComplete = "off", ...props }: ComponentProps<"textarea">) {
  return <textarea autoComplete={autoComplete} {...props} />;
}
