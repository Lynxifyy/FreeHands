import { cn } from "#/utils/utils";

// Decorative ASCII art inside the terminal window. Kept out of JSX so the
// i18n literal-string rule sees data, not translatable copy.
const TERMINAL_TITLE = ">_ terminal";

const TERMINAL_ART: Array<{
  x: number;
  y: number;
  size: number;
  bold?: boolean;
  text: string;
}> = [
  { x: 21, y: 54, size: 11.5, bold: true, text: "$ ./cat3d" },
  { x: 27, y: 76, size: 10.2, text: "  /\\_/\\ " },
  { x: 27, y: 88, size: 10.2, text: " ( o.o )" },
  { x: 27, y: 100, size: 10.2, text: "  > ^ < " },
  { x: 27, y: 112, size: 10.2, text: " / ## \\ " },
  { x: 27, y: 124, size: 10.2, text: "| #  # |" },
  { x: 27, y: 136, size: 10.2, text: "| ## # |)" },
  { x: 27, y: 148, size: 10.2, text: " \\_##_/(_" },
];

/**
 * The three isometric boxes, one entry per box so a caller can animate them
 * independently. Face order is top (lightest), front-left (mid),
 * front-right (darkest).
 */
const BOXES: Array<{
  name: string;
  faces: Array<{ points: string; fill: string }>;
}> = [
  {
    name: "left",
    faces: [
      { points: "400,437 252,511 104,437 252,363", fill: "#82ccfb" },
      { points: "104,437 252,511 252,697 104,623", fill: "#46a8ec" },
      { points: "252,511 400,437 400,623 252,697", fill: "#2c84c8" },
    ],
  },
  {
    name: "right",
    faces: [
      { points: "400,437 548,511 696,437 548,363", fill: "#ffe169" },
      { points: "400,437 548,511 548,697 400,623", fill: "#f3b622" },
      { points: "548,511 696,437 696,623 548,697", fill: "#d99409" },
    ],
  },
  {
    name: "top",
    faces: [
      { points: "400,103 548,177 400,251 252,177", fill: "#ff7d70" },
      { points: "252,177 400,251 400,437 252,363", fill: "#e95747" },
      { points: "400,251 548,177 548,363 400,437", fill: "#c93e30" },
    ],
  },
];

interface StackedBoxesMarkProps {
  /** Diameter in pixels. */
  size?: number;
  className?: string;
  /** Optional test id for the root element. */
  testId?: string;
  /**
   * Tags each box with `fh-mark-box fh-mark-box--<name>` so an enclosing
   * animation (the boot splash) can drop the boxes in one at a time.
   * Rendering is identical either way.
   */
  animated?: boolean;
}

/**
 * FreeHands brand mark: three stacked isometric 3D boxes (coral red on top,
 * sky blue bottom-left, golden yellow bottom-right) with a tiny terminal
 * window running an ASCII cat inside the blue box. Transparent background.
 */
export function StackedBoxesMark({
  size = 24,
  className,
  testId = "stacked-boxes-mark",
  animated = false,
}: StackedBoxesMarkProps) {
  return (
    <svg
      xmlns="http://www.w3.org/2000/svg"
      viewBox="0 0 800 800"
      width={size}
      height={size}
      data-testid={testId}
      aria-hidden="true"
      className={cn("shrink-0 select-none", className)}
    >
      {BOXES.map((box) => (
        <g
          key={box.name}
          className={
            animated ? `fh-mark-box fh-mark-box--${box.name}` : undefined
          }
          stroke="#111111"
          strokeWidth={18}
          strokeLinejoin="round"
          strokeLinecap="round"
        >
          {box.faces.map((face) => (
            <polygon key={face.points} points={face.points} fill={face.fill} />
          ))}
        </g>
      ))}

      <g transform="matrix(1, 0.5, 0, 1, 104, 437)">
        <rect
          x={13}
          y={15}
          width={122}
          height={156}
          rx={5}
          ry={5}
          fill="#0d1114"
          stroke="#111111"
          strokeWidth={6}
        />
        <rect x={14} y={16} width={120} height={19} fill="#20262b" />
        <text
          x={20}
          y={29}
          fill="#cfd8dc"
          fontFamily="'Courier New', Courier, monospace"
          fontSize={9.5}
          fontWeight="bold"
        >
          {TERMINAL_TITLE}
        </text>
        <g fill="#39ff14" fontFamily="'Courier New', Courier, monospace">
          {TERMINAL_ART.map((line) => (
            <text
              key={line.y}
              x={line.x}
              y={line.y}
              fontSize={line.size}
              fontWeight={line.bold ? "bold" : undefined}
            >
              {line.text}
            </text>
          ))}
        </g>
      </g>
    </svg>
  );
}
