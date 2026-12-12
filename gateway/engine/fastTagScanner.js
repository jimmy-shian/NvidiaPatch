/**
 * 急速標記掃描器（Fast Tag Scanner）
 *
 * 使用 V8 原生層正則引擎進行單次掃描（Single-Pass Native Scanning），
 * 自動跳過 Code Block、Inline Code、HTML 註解、CDATA、網址與泛型語法，
 * 並以 O(1) 堆疊追蹤 XML / HTML 標記的配對狀態。
 */

const { VOID_TAGS } = require('./constants');

function isTagNameStart(code) {
  return (code >= 65 && code <= 90) || (code >= 97 && code <= 122) || code === 95;
}

function isTagNameChar(code) {
  return (
    (code >= 65 && code <= 90) ||
    (code >= 97 && code <= 122) ||
    (code >= 48 && code <= 57) ||
    code === 58 ||
    code === 46 ||
    code === 95 ||
    code === 45
  );
}

function isGenericPrevChar(code) {
  return (
    (code >= 65 && code <= 90) ||
    (code >= 97 && code <= 122) ||
    (code >= 48 && code <= 57) ||
    code === 95 ||
    code === 46
  );
}

function isWhitespace(code) {
  return code === 32 || code === 9 || code === 10 || code === 13 || code === 12;
}

function scanTags(content, options = {}) {
  if (!content || typeof content !== 'string') {
    return { valid: true, unclosedTags: [], malformedTags: [], mismatchedTags: [] };
  }

  const len = (options.maxLength && options.maxLength > 0 && options.maxLength < content.length)
    ? options.maxLength
    : content.length;

  let nextLt = content.indexOf('<');
  if (nextLt === -1 || nextLt >= len) {
    return { valid: true, unclosedTags: [], malformedTags: [], mismatchedTags: [] };
  }

  let nextTick = content.indexOf('`');
  let nextTilde = content.indexOf('~');

  const maxErrors = options.maxErrors || 20;
  const stack = [];
  const mismatchedTags = [];
  let i = 0;

  while (i < len) {
    if (nextLt !== -1 && nextLt < i) nextLt = content.indexOf('<', i);
    if (nextTick !== -1 && nextTick < i) nextTick = content.indexOf('`', i);
    if (nextTilde !== -1 && nextTilde < i) nextTilde = content.indexOf('~', i);

    let nextPos = len;
    if (nextLt !== -1 && nextLt < nextPos) nextPos = nextLt;
    if (nextTick !== -1 && nextTick < nextPos) nextPos = nextTick;
    if (nextTilde !== -1 && nextTilde < nextPos) nextPos = nextTilde;

    if (nextPos >= len) break;
    i = nextPos;

    const ch = content.charCodeAt(i);

    if (ch === 96) {
      if (i + 2 < len && content.charCodeAt(i + 1) === 96 && content.charCodeAt(i + 2) === 96) {
        const end = content.indexOf('```', i + 3);
        i = (end === -1 || end >= len) ? len : end + 3;
      } else {
        const end = content.indexOf('`', i + 1);
        const nl = content.indexOf('\n', i + 1);
        if (end !== -1 && end < len && (nl === -1 || end < nl)) {
          i = end + 1;
        } else {
          i += 1;
        }
      }
      continue;
    }

    if (ch === 126) {
      if (i + 2 < len && content.charCodeAt(i + 1) === 126 && content.charCodeAt(i + 2) === 126) {
        const end = content.indexOf('~~~', i + 3);
        i = (end === -1 || end >= len) ? len : end + 3;
      } else {
        i += 1;
      }
      continue;
    }

    if (i + 1 >= len) break;
    const nextCh = content.charCodeAt(i + 1);

    if (nextCh === 33) {
      if (content.startsWith('<!--', i)) {
        const end = content.indexOf('-->', i + 4);
        i = (end === -1 || end >= len) ? len : end + 3;
        continue;
      }
      if (content.startsWith('<![CDATA[', i)) {
        const end = content.indexOf(']]>', i + 9);
        i = (end === -1 || end >= len) ? len : end + 3;
        continue;
      }
      i += 1;
      continue;
    }

    if (nextCh === 63) {
      const end = content.indexOf('?>', i + 2);
      if (end !== -1 && end < len) {
        i = end + 2;
      } else {
        i += 1;
      }
      continue;
    }

    if (
      (nextCh === 104 || nextCh === 72) &&
      (content.startsWith('<http:', i) || content.startsWith('<https:', i))
    ) {
      const end = content.indexOf('>', i + 6);
      if (end !== -1 && end < len) {
        i = end + 1;
        continue;
      }
    }

    const isClosing = nextCh === 47;
    const nameStart = isClosing ? i + 2 : i + 1;
    if (nameStart >= len || !isTagNameStart(content.charCodeAt(nameStart))) {
      i += 1;
      continue;
    }

    let nameEnd = nameStart + 1;
    while (nameEnd < len && isTagNameChar(content.charCodeAt(nameEnd))) {
      nameEnd += 1;
    }

    let closeIdx = -1;
    let isSelfClosingSlash = false;

    if (nameEnd < len) {
      const afterName = content.charCodeAt(nameEnd);
      if (afterName === 62) {
        closeIdx = nameEnd;
      } else if (afterName === 47 && nameEnd + 1 < len && content.charCodeAt(nameEnd + 1) === 62) {
        closeIdx = nameEnd + 1;
        isSelfClosingSlash = true;
      } else if (isWhitespace(afterName)) {
        let j = nameEnd + 1;
        while (j < len) {
          const c = content.charCodeAt(j);
          if (c === 62) {
            closeIdx = j;
            if (content.charCodeAt(j - 1) === 47) {
              isSelfClosingSlash = true;
            }
            break;
          }
          if (c === 34) {
            const q = content.indexOf('"', j + 1);
            if (q === -1 || q >= len) break;
            j = q + 1;
            continue;
          }
          if (c === 39) {
            const q = content.indexOf("'", j + 1);
            if (q === -1 || q >= len) break;
            j = q + 1;
            continue;
          }
          j += 1;
        }
      }
    }

    if (closeIdx === -1) {
      i = nameEnd;
      continue;
    }

    if (!isClosing && i > 0 && isGenericPrevChar(content.charCodeAt(i - 1))) {
      i = closeIdx + 1;
      continue;
    }

    const tagNameRaw = content.slice(nameStart, nameEnd);
    const tagName = tagNameRaw.toLowerCase();
    const isSelfClosing = isSelfClosingSlash || VOID_TAGS.has(tagName);

    if (isClosing) {
      if (stack.length === 0) {
        mismatchedTags.push(`</${tagNameRaw}>`);
      } else if (stack[stack.length - 1] === tagName) {
        stack.pop();
      } else {
        let foundIdx = -1;
        for (let s = stack.length - 2; s >= 0; s -= 1) {
          if (stack[s] === tagName) {
            foundIdx = s;
            break;
          }
        }

        if (foundIdx !== -1) {
          stack.length = foundIdx;
        } else {
          mismatchedTags.push(`</${tagNameRaw}>`);
        }
      }

      if (mismatchedTags.length >= maxErrors) {
        break;
      }
    } else if (!isSelfClosing) {
      stack.push(tagName);
    }

    i = closeIdx + 1;
  }

  if (stack.length > 0 || mismatchedTags.length > 0) {
    return {
      valid: false,
      unclosedTags: [...new Set(stack)],
      malformedTags: [],
      mismatchedTags: [...new Set(mismatchedTags)].slice(0, 8)
    };
  }

  return { valid: true, unclosedTags: [], malformedTags: [], mismatchedTags: [] };
}

module.exports = {
  scanTags
};
