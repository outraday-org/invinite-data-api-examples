import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { verifyLabPin, type LabPin } from '../data/lab-input.ts';
import { refuse, type Calendar } from './price-rule.ts';

type CalendarModule = { normalizeCalendar: (raw: unknown) => Calendar };
function calendarModule(value: unknown): value is CalendarModule { return !!value && typeof value === 'object' && typeof Reflect.get(value, 'normalizeCalendar') === 'function'; }
/** Host-only loader, separate from the sealed effects calculation closure.
 * Validates a pinned supplied calendar module, never calendar completeness. */
export async function loadPaperCalendarValidator(root: string, pin: LabPin): Promise<(raw: unknown) => Calendar> {
  await verifyLabPin(root, pin);
  if (!pin.files['src/daily-data.ts']) refuse('calendar_validator_unpinned');
  const module: unknown = await import(pathToFileURL(join(root, 'src/daily-data.ts')).href);
  if (!calendarModule(module)) refuse('calendar_validator_missing');
  return module.normalizeCalendar;
}
