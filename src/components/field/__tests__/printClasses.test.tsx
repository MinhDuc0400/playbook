import { render } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { createDefaultFields, DEFAULT_BALL_SPOT } from '@/domain/field';
import { FieldContext } from '../FieldContext';
import { PlayerToken } from '../PlayerToken';
import { printClass } from '../printClasses';
import { RoutePath } from '../RoutePath';
import { fitViewport } from '../viewport';

describe('print colours (FR-IO-09, D-56)', () => {
  afterEach(() => document.documentElement.classList.remove('dark'));

  it('T-WB-09 printClass drops dark: variants only when printing', () => {
    expect(printClass('text-blue-700 dark:text-blue-300', true)).toBe('text-blue-700');
    expect(printClass('text-blue-700 dark:text-blue-300', false)).toBe('text-blue-700 dark:text-blue-300');
    expect(printClass(undefined, true)).toBeUndefined();
  });

  it('T-WB-10 RoutePath and PlayerToken under print carry no dark: classes, even in dark mode', () => {
    document.documentElement.classList.add('dark');
    const viewport = fitViewport(300, 200, { minX: -12.5, maxX: 12.5, minY: -5, maxY: 15 });
    const { container } = render(
      <FieldContext.Provider
        value={{ viewport, field: createDefaultFields()['5v5'], ballSpot: DEFAULT_BALL_SPOT, print: true }}
      >
        <svg>
          <RoutePath variant="route" from={{ x: 0, y: 0 }} path={[{ x: 0, y: 5 }]} />
          <RoutePath variant="option-man" from={{ x: 0, y: 5 }} path={[{ x: 3, y: 8 }]} />
          <RoutePath variant="motion" from={{ x: 0, y: 0 }} path={[{ x: 3, y: 0 }]} />
          <PlayerToken id="x" side="offense" label="X" pos={{ x: 0, y: 0 }} progressionIndex={1} />
        </svg>
      </FieldContext.Provider>,
    );
    const classes = [...container.querySelectorAll('[class]')].map((e) => e.getAttribute('class') ?? '');
    expect(classes.length).toBeGreaterThan(0);
    expect(classes.filter((c) => c.includes('dark:'))).toEqual([]);
  });
});
