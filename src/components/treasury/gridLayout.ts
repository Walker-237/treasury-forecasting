export const GROUP_LABEL_WIDTH = '96px'
export const ROW_LABEL_WIDTH = '210px'

export function gridTemplateColumns(columnCount: number) {
  return `${GROUP_LABEL_WIDTH} ${ROW_LABEL_WIDTH} repeat(${columnCount}, minmax(136px, 1fr))`
}
