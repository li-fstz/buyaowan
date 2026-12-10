import { Box, Text } from 'ink';
import React from 'react';

import { buildMiniCalendar, cellText, weekLabels, type Mark } from '../core/minical.ts';
import type { ISODate } from '../core/types.ts';

const WEEK_HEADERS = ['一', '二', '三', '四', '五', '六', '日'];

export interface MiniCalendarProps {
  year: number;
  month: number;
  today: ISODate;
  marks?: Mark[];
  width?: number;
}

function colorFor(kind: Mark['kind'] | undefined, inMonth: boolean): string | undefined {
  if (!inMonth) return 'gray';
  switch (kind) {
    case 'buy':
      return 'green';
    case 'whitelist':
      return 'cyan';
    case 'blacklist':
      return 'red';
    case 'risk':
      return 'red';
    case 'today':
      return 'white';
    default:
      return undefined;
  }
}

/** tiny 日历：一屏看完这个月哪天能买、哪天不能买 */
export function MiniCalendar({ year, month, today, marks = [], width = 5 }: MiniCalendarProps) {
  const cal = buildMiniCalendar(year, month, today, marks);

  return (
    <Box flexDirection="column">
      <Box>
        {weekLabels().map((label) => (
          <Text key={label} color="gray" dimColor>
            {` ${label}`.padEnd(width)}
          </Text>
        ))}
      </Box>
      {cal.weeks.map((week, rowIndex) => (
        <Box key={rowIndex}>
          {week.map((cell) => (
            <Text
              key={cell.date}
              color={colorFor(cell.mark?.kind, cell.inMonth)}
              dimColor={!cell.inMonth}
              bold={cell.mark?.kind === 'buy' || cell.isToday}
            >
              {cellText(cell).padEnd(width)}
            </Text>
          ))}
        </Box>
      ))}
    </Box>
  );
}

export { WEEK_HEADERS };
