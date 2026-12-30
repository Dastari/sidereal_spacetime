/** A star, planet or moon as the star chart tells it to somebody who has been there (#3145). */
export interface ChartedBody {
  readonly id: string;
  readonly name: string;
  readonly kind: string;
  readonly x: number;
  readonly y: number;
  readonly height: number;
  readonly radius: number;
  readonly appearance: string;
  readonly parentId: string | null;
}
