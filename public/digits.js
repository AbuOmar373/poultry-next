// Preserve digit strings (e.g. one-time codes), including leading zeros.
export function latinDigits(text) {
  return text.replace(/[٠-٩۰-۹०-९]/gu, digit => {
    const zero = digit >= '०' ? '०' : digit >= '۰' ? '۰' : '٠';
    return digit.charCodeAt(0) - zero.charCodeAt(0);
  });
}
