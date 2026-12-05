import { Fragment } from 'react';

interface LinkifiedTextProps {
  text: string;
  className?: string;
  linkClassName?: string;
}

const URL_REGEX = /(https?:\/\/[^\s<>"'`]+)/g;
const TRAILING_PUNCTUATION = /[.,;:!?)}\]]|[。，、；：！？）】》」』]$/;

function splitTrailingPunctuation(rawUrl: string): { url: string; trailing: string } {
  let url = rawUrl;
  let trailing = '';

  while (url.length > 0) {
    const lastChar = url[url.length - 1];
    // Preserve balanced parentheses inside URLs (e.g., Wikipedia links)
    if (lastChar === ')') {
      const openCount = (url.match(/\(/g) ?? []).length;
      const closeCount = (url.match(/\)/g) ?? []).length;
      if (closeCount <= openCount) break;
    }
    if (TRAILING_PUNCTUATION.test(lastChar)) {
      trailing = lastChar + trailing;
      url = url.slice(0, -1);
    } else {
      break;
    }
  }

  return { url, trailing };
}

/**
 * Safely detects http(s) URLs in plain text and renders them as clickable external links.
 */
export function LinkifiedText({
  text,
  className,
  linkClassName = 'font-medium text-orange-600 underline decoration-orange-300 underline-offset-2 break-all hover:text-orange-700',
}: LinkifiedTextProps) {
  const parts = text.split(URL_REGEX);

  return (
    <span className={className}>
      {parts.map((part, idx) => {
        if (idx % 2 === 1 && /^https?:\/\//i.test(part)) {
          const { url, trailing } = splitTrailingPunctuation(part);
          if (!url) return <Fragment key={idx}>{part}</Fragment>;
          return (
            <Fragment key={idx}>
              <a
                href={url}
                target="_blank"
                rel="noopener noreferrer"
                className={linkClassName}
              >
                {url}
              </a>
              {trailing}
            </Fragment>
          );
        }
        return <Fragment key={idx}>{part}</Fragment>;
      })}
    </span>
  );
}
