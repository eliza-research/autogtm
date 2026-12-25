// spec/app/index.md, "A link opens only a web page"
import { linked, shortLink } from "./links.ts";

const style = "text-info underline underline-offset-2 wrap-anywhere";
const bound = { "data-story": 'spec/app/index.md, "Story: Approve messages and answer replies"', "data-quint": "linkOpens" } as const;

export function WebLink({ href, text }: { href: string; text?: string }) {
  return href.startsWith("mailto:") ? <a {...bound} className={style} href={href}>{text ?? href.slice(7)}</a>
    : <a {...bound} className={style} href={href} title={href} target="_blank" rel="noopener noreferrer">{text ?? shortLink(href)}</a>;
}

export function LinkText({ text }: { text: string }) {
  return (
    <p className="whitespace-pre-wrap wrap-anywhere">
      {linked(text).map(piece => piece.href ? <WebLink key={piece.at} href={piece.href} text={piece.text} /> : <span key={piece.at}>{piece.text}</span>)}
    </p>
  );
}
