import type { ReactNode } from 'react';
import type { TableCell, TableRow, TableRule } from '../shared/tex';

const ruled = (rules: TableRule[], cell: TableCell) => rules.find(rule => rule.from < cell.column + cell.span && rule.to >= cell.column)?.weight;

/** booktabs rules are heavy, `\midrule`/`\hline` light; `\cmidrule`/`\cline` cover only their columns. */
export function TexTable({ rows, cell }: { rows: TableRow[]; cell(cell: TableCell): ReactNode }) {
  return <div className="tex-table-scroll"><table className="tex-table"><tbody>{rows.map((row, index) => <tr key={index}>
    {row.cells.map(item => <td key={item.column} colSpan={item.span > 1 ? item.span : undefined} style={{ textAlign: item.align }}
      data-above={ruled(row.above, item)} data-below={ruled(row.below, item)} data-wrap={item.wrap || undefined}>{cell(item)}</td>)}
  </tr>)}</tbody></table></div>;
}
