import type { ReactNode } from 'react'

/** A wide table scrolls; the scrolling area is focusable and named for the keyboard. */
export function DataTable(props: {
  caption: string
  columns: { label: string; numeric?: boolean }[]
  children: ReactNode
}) {
  return (
    <div className="scroll" role="region" aria-label={props.caption} tabIndex={0}>
      <table>
        <caption>{props.caption}</caption>
        <thead>
          <tr>
            {props.columns.map((column) => (
              <th key={column.label} scope="col" className={column.numeric ? 'num' : undefined}>
                {column.label}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>{props.children}</tbody>
      </table>
    </div>
  )
}
