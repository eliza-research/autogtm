// spec/app/index.md, "Story: Work one project from research to results"
import { useRef } from "react";
import { localDate } from "./inbox.ts";
import type { PipelineView } from "./view.ts";

export interface Binding { readonly "data-story": string; readonly "data-quint": string }

export const prospect: Binding = {
  "data-story": 'spec/engine/index.md, "Story: Run a local prospecting pipeline"', "data-quint": "prospectDecision",
};

export const showOnMount = (element: HTMLElement | null) => { element?.scrollIntoView({ block: "nearest", inline: "center" }); };
export const focusOnMount = (element: HTMLElement | null) => { element?.focus(); };

const lost = () => document.activeElement === document.body;
const moved = (element: HTMLElement | null) => element?.closest("[data-moved]") ? element : null;
export const focusIfLost = (element: HTMLElement | null) => { if (lost()) moved(element)?.focus({ preventScroll: true }); };
export const focusTitle = (element: HTMLElement | null) => {
  if (lost() || document.activeElement?.closest("header")) moved(element)?.focus({ preventScroll: true });
};
export const focusTab = (element: HTMLElement | null) => {
  showOnMount(element);
  focusIfLost(element);
};

export function useReturnFocus() {
  const lastRef = useRef("");
  return {
    returnTo: (key: string) => { lastRef.current = key; },
    opener: (key: string) => (element: HTMLElement | null) => {
      if (!element || lastRef.current !== key) return;
      lastRef.current = "";
      element.focus();
    },
    holder: (key: string) => (element: HTMLElement | null) => {
      if (!element || lastRef.current !== key || !lost()) return;
      lastRef.current = "";
      element.focus({ preventScroll: true });
    },
  };
}

const clock = new Intl.DateTimeFormat("en-GB", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" });
const dayName = new Intl.DateTimeFormat("en-GB", { day: "numeric", month: "short" });
export const when = (at: number | null) => at === null || at <= 0 ? "Never" : clock.format(at);
export const shortDay = (at: number) => dayName.format(at);
export const day = (at: number) => new Date(at).toISOString().slice(0, 10);

const hour = 3_600_000;
export function waited(since: number, now: number) {
  const hours = Math.floor((now - since) / hour);
  const [count, unit] = hours < 24 ? [hours, "hour"] : [Math.floor(hours / 24), "day"];
  return count < 1 ? "Just now" : String(count) + " " + unit + (count === 1 ? "" : "s");
}

// spec/app/index.md, "A next step takes a reply off the list"
export const laterDays = (now: number) => ([["Tomorrow", 1], ["In 3 days", 3], ["Next week", 7]] as const).map(([label, days]) => {
  const at = new Date(now);
  at.setDate(at.getDate() + days);
  return [label, localDate(at.getTime())] as const;
});

export function short(text: string) {
  return text.length > 40 ? text.slice(0, 40).replace(/\s+\S*$/u, "") + "…" : text;
}

const channels: Partial<Record<string, string>> = {
  x: "X", twitter: "X", linkedin: "LinkedIn", tiktok: "TikTok", youtube: "YouTube", whatsapp: "WhatsApp", github: "GitHub", sms: "SMS",
  imessage: "iMessage", hackernews: "Hacker News",
};
export const word = (value: string) => value.charAt(0).toUpperCase() + value.slice(1).replaceAll(/[-_]/gu, " ");
const sentence = /^.*?[.](?=\s)/u;
export const firstSentence = (text: string) => (sentence.exec(text)?.[0] ?? text).replace(/[.]$/u, "");
export const channelName = (channel: string) => channels[channel.toLowerCase()] ?? word(channel);

export const single = (run: () => void) => (event: { readonly detail: number }) => { if (event.detail <= 1) run(); };

const link = /https?:\/\/[^\s<>"')]+/gu;
export function knownPages(view: PipelineView, contactId: string) {
  const buyer = view.buyers.find(row => row.contactId === contactId);
  const domain = buyer?.domain ?? view.people.find(row => row.contactId === contactId)?.domain;
  const texts = [buyer?.evidence, view.companies.find(row => row.domain === domain)?.evidence,
    ...view.signals.filter(row => row.domain === domain).map(row => row.source)];
  return [...new Set(texts.flatMap(text => text?.match(link) ?? []))];
}
