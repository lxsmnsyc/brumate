---
'brumate': minor
---

A table part that the HTML parser wraps is a compile error (BRM219): a `<tr>`, `<td>`, `<th>` or `<col>` straight in a `<table>`, and a `<td>` or `<th>` straight in a `<tbody>`, `<thead>` or `<tfoot>`. Write the `<tbody>`, `<tr>` or `<colgroup>` yourself. BRM185 also reports a table part in a cell or caption, any element other than `col` or `template` in a `<colgroup>`, an `<option>` or `<optgroup>` in an `<option>`, an `<optgroup>` in an `<optgroup>`, a `<select>` in a `<select>`, and a ruby part in an `<rb>`, `<rt>`, `<rp>` or `<rtc>` that it closes. To fix these, move the element out of the parent, or close the first element before you open the next.
