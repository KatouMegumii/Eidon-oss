import {
  Braces,
  CalendarClock,
  CalendarDays,
  CaseSensitive,
  Clock,
  HelpCircle,
  ToggleLeft,
} from 'lucide-react'

/** Shared dtype icon — used by the dataset detail field list and the import
 *  wizard's field table so the type glyphs stay consistent. */
export function DtypeIcon({ dtype, size = 13 }: { dtype: string; size?: number }) {
  switch (dtype) {
    case 'string':
      return <CaseSensitive size={size} />
    case 'integer':
      return <span className="dtype-glyph">123</span>
    case 'decimal':
      return <span className="dtype-glyph">.00</span>
    case 'float':
      return <span className="dtype-glyph">1.2</span>
    case 'boolean':
      return <ToggleLeft size={size} />
    case 'json':
      return <Braces size={size} />
    case 'date':
      return <CalendarDays size={size} />
    case 'time':
      return <Clock size={size} />
    case 'timestamp':
      return <CalendarClock size={size} />
    default:
      return <HelpCircle size={size} />
  }
}
