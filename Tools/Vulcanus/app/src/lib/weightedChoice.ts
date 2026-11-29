import { z } from 'zod';

export function weightedChoices<T extends z.ZodType>(option: T) {
  return z
    .array(
      z.strictObject({
        option,
        weight: z.int().positive().meta({
          title: 'Weight',
          description:
            'Relative chance of selecting this option. A weight of 4 is twice as likely as a weight of 2.',
        }),
      }),
    )
    .min(1);
}

export function pickWeighted<T>(
  choices: readonly { option: T; weight: number }[],
  random: () => number,
): T {
  let draw = random() * choices.reduce((sum, { weight }) => sum + weight, 0);
  for (const { option, weight } of choices) {
    if (draw < weight) return option;
    draw -= weight;
  }
  throw new Error('Weights did not produce a choice.');
}
