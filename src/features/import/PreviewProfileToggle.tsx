import { Switch } from '../../components/controls/Switch'

/**
 * 预览表头那枚「字段 Profile」开关（2026-10-22 从 `DataVersionPreview` 抽出来）。
 *
 * 为什么单独一个文件：它是**整行可点**的开关（点文字也能切），而共享 `Switch` 只是那枚控件 ——
 * 这层"行"的语义留在这里，开关本身仍是唯一那份原语。抽出来也让 `DataVersionPreview`
 * 不再为这 10 行付行数（那份文件有行数棘轮）。
 */
export function PreviewProfileToggle({
  on,
  onToggle,
}: {
  on: boolean
  onToggle: (next: boolean) => void
}) {
  return (
    <label
      className="preview-toggle"
      onClick={(e) => {
        // 点在开关上时它自己已经翻过了（`Switch` 的 onChange），这一层只管"点文字也能切"
        if (!(e.target as HTMLElement).closest('button')) onToggle(!on)
      }}
    >
      <Switch size="sm" checked={on} onChange={onToggle} label="字段 Profile" />
      <span className="preview-toggle__label">字段 Profile</span>
    </label>
  )
}
