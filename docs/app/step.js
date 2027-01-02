// A STEP file can lose records without any visible damage. web-ifc then places
// the element at a default position or scale instead of reporting an error.
// Scan the raw bytes once, as they are read, for references to records that
// do not exist. Only such a file needs the slower check of each element.
// The same pass finds a number that two records share.

// Express IDs can be sparse, so keep one bit per ID in pages of 32,768. Dense
// IDs up to 655 million fit in the page limit, which is 80 MB per set.
const maxPages = 20000;
function idSet() {
  const pages = new Map();
  let last = -1,
    page;
  return {
    pages,
    // Returns whether the ID is new, or null once the page limit is reached.
    add(id) {
      const key = Math.floor(id / 32768);
      if (key !== last) {
        page = pages.get(key);
        if (!page) {
          if (pages.size >= maxPages) return null;
          pages.set(key, (page = new Uint32Array(1024)));
        }
        last = key;
      }
      const bit = id % 32768,
        mask = 1 << (bit & 31),
        added = !(page[bit >> 5] & mask);
      page[bit >> 5] |= mask;
      return added;
    },
  };
}

export function referenceScan() {
  const defined = idSet(),
    used = idSet();
  let text = false,
    comment = false,
    digits = false,
    pending = false,
    overflow = false,
    previous = 0,
    repeated = 0,
    id = 0;
  return {
    // Chunks can split an ID, a string or a comment at any byte.
    push(bytes) {
      if (overflow) return;
      for (let i = 0; i < bytes.length; i++) {
        if (text) {
          // A doubled quote closes and reopens the string.
          i = bytes.indexOf(39, i);
          if (i < 0) return;
          text = false;
          continue;
        }
        const c = bytes[i];
        if (comment) {
          if (c === 47 && previous === 42) comment = false;
          previous = c;
          continue;
        }
        if (digits) {
          if (c >= 48 && c <= 57) {
            id = id * 10 + c - 48;
            continue;
          }
          digits = false;
          pending = true;
        }
        if (pending) {
          if (c === 32 || (c >= 9 && c <= 13)) continue;
          // A comment can sit between the ID and its equals sign.
          if (c === 47 || (c === 42 && previous === 47)) {
            comment = c === 42;
            previous = comment ? 0 : c;
            continue;
          }
          pending = false;
          const added = (c === 61 ? defined : used).add(id);
          if (added === null) {
            overflow = true;
            return;
          }
          if (c === 61 && !added) repeated ||= id;
        }
        if (c === 35) {
          digits = true;
          id = 0;
        } else if (c === 39) text = true;
        else if (c === 42 && previous === 47) comment = true;
        previous = comment ? 0 : c;
      }
    },
    repeated: () => repeated,
    // IDs too sparse to track cannot be cleared, so ask for the slower check.
    dangling() {
      if (overflow) return true;
      for (const [key, page] of used.pages) {
        const known = defined.pages.get(key);
        if (page.some((bits, i) => bits & ~(known?.[i] ?? 0))) return true;
      }
      return false;
    },
  };
}

// The closing keyword follows the last record, so a file without it was cut off.
export const complete = (tail) => /END-ISO-10303-21\s*;\s*$/.test(tail);
