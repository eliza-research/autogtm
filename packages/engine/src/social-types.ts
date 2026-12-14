// spec/engine/index.md, "Story: Publish reviewed social content and reconcile delivery"
export type SocialChannel = "x" | "facebook" | "instagram" | "tiktok" | "youtube" | "bluesky" | "mastodon";

export interface SocialAccount {
  channel: SocialChannel;
  accountId: string;
}

export type SocialPublishInput = SocialAccount & (
  | { channel: "x" | "facebook" | "bluesky" | "mastodon"; text: string }
  | { channel: "x"; text: string; original: true; assetHash: string; videoBase64: string }
  | { channel: "instagram"; text: string; imageUrl: string }
  | { channel: "instagram"; text: string; videoUrl: string; videoBase64: string }
  | { channel: "tiktok"; videoBase64: string }
  | { channel: "youtube"; title: string; text: string; videoBase64: string; privacyStatus: "private" | "unlisted" | "public"; madeForKids: boolean; containsSyntheticMedia: boolean }
);

export interface SocialMetricsInput extends SocialAccount {
  receipt: string;
}

export interface SocialTransport {
  origin: string;
}

export interface SocialOutcome {
  state: "confirmed" | "uncertain" | "rejected" | "takeover";
  receipt?: string;
  text: string;
}

export interface SocialMetrics {
  views: number | null;
  likes: number | null;
  comments: number | null;
  shares: number | null;
}

export type SocialExamples = { [C in SocialChannel]: Exclude<SocialPublishInput, { videoUrl: string } | { assetHash: string }> & { channel: C } };
