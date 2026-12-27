// Where the first render of a page ends, for the server that writes it and the code that reads it.

/** The server writes this after a first render with no `</html>`, when the response goes on. */
export const PAGE_END = '<!--b-page-end-->';

// A page with `</html>` gets no mark, so a mark before `</html>` is content, such as the text of
// an inline script.
export const HTML_END: RegExp = /<\/html\s*>|<!--b-page-end-->(?![^]*<\/html\s*>)/gi;
