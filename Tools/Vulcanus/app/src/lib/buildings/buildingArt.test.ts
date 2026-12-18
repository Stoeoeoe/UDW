import { describe, expect, it } from 'vitest';
import { inkInnerEdges } from './buildingArt';
import { defaultKitAppearance } from './kitAppearance';

const grade = { ...defaultKitAppearance.grade, outlineColor: '#000000', litEdgeMix: 0 };

/** An opaque grey image `width` wide and one row tall, with the depth of each pixel. */
function row(depths: number[]) {
  const data = Uint8ClampedArray.from(depths.flatMap(() => [200, 200, 200, 255]));
  return { image: { data, width: depths.length, height: 1 } as ImageData, depth: Float32Array.from(depths) };
}
const inked = ({ data }: ImageData) => [...Array(data.length / 4).keys()].filter((pixel) => data[4 * pixel] === 0);

describe('inkInnerEdges', () => {
  it('outlines the wall beside a column that stands in front of it, not the column', () => {
    const { image, depth } = row([10, 10, 10, 9, 9, 10, 10]);
    inkInnerEdges(image, depth, grade);
    expect(inked(image)).toEqual([2, 5]);
  });

  it('leaves a surface that recedes steeply but evenly alone', () => {
    const { image, depth } = row([10, 10.5, 11, 11.5, 12]);
    inkInnerEdges(image, depth, grade);
    expect(inked(image)).toEqual([]);
  });

  it('leaves small steps such as a sill alone', () => {
    const { image, depth } = row([10, 10, 9.9, 9.9, 10]);
    inkInnerEdges(image, depth, grade);
    expect(inked(image)).toEqual([]);
  });
});
