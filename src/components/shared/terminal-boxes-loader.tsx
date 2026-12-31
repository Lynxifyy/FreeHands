import { cn } from "#/utils/utils";

interface TerminalBoxesLoaderProps {
  /** Diameter in pixels. */
  size?: number;
  className?: string;
  /** Optional test id for the root element. */
  testId?: string;
}

/**
 * Monochrome black-and-white terminal-style loader built from the 3 stacked
 * 3D boxes:
 * 1. Boxes rest stacked in pyramid formation.
 * 2. They split outward into a symmetric ring.
 * 3. They orbit 360° around each other with fading orbital motion trails.
 * 4. They pull back inward, bounce, and snap back together.
 *
 * Purely decorative (`aria-hidden`) and stops under `prefers-reduced-motion`.
 */
export function TerminalBoxesLoader({
  size = 48,
  className,
  testId = "terminal-boxes-loader",
}: TerminalBoxesLoaderProps) {
  return (
    <svg
      xmlns="http://www.w3.org/2000/svg"
      viewBox="0 0 120 120"
      width={size}
      height={size}
      data-testid={testId}
      aria-hidden="true"
      className={cn("shrink-0 select-none overflow-visible", className)}
    >
      <g
        className="animate-[terminal-boxes-ring-spin_3.2s_cubic-bezier(0.45,0.05,0.55,0.95)_infinite] motion-reduce:animate-none"
        style={{ transformOrigin: "60px 60px" }}
      >
        {/* Fading orbital trail arcs sweeping behind each orbiting box */}
        <g
          fill="none"
          stroke="#ffffff"
          strokeLinecap="round"
          className="animate-[terminal-boxes-trail_3.2s_ease-in-out_infinite] motion-reduce:opacity-0"
          style={{ transformOrigin: "60px 60px" }}
        >
          <circle
            cx={60}
            cy={60}
            r={28}
            strokeWidth={2.2}
            strokeDasharray="24 34"
            strokeOpacity={0.8}
          />
          <circle
            cx={60}
            cy={60}
            r={28}
            strokeWidth={1.2}
            strokeDasharray="16 42"
            strokeDashoffset={-14}
            strokeOpacity={0.35}
          />
        </g>

        {/* Bottom-left box (B&W isometric cube with terminal prompt glyph) */}
        <g
          className="animate-[terminal-box-split-left_3.2s_cubic-bezier(0.34,1.56,0.64,1)_infinite] motion-reduce:animate-none"
          style={{ transformOrigin: "60px 60px" }}
        >
          <g transform="translate(44, 70)">
            <polygon
              points="0,-18 16,-10 0,-2 -16,-10"
              fill="#ffffff"
              stroke="#0a0a0a"
              strokeWidth={2.2}
              strokeLinejoin="round"
            />
            <polygon
              points="-16,-10 0,-2 0,18 -16,10"
              fill="#0a0a0a"
              stroke="#ffffff"
              strokeWidth={2.2}
              strokeLinejoin="round"
            />
            <polygon
              points="0,-2 16,-10 16,10 0,18"
              fill="#d4d4d4"
              stroke="#0a0a0a"
              strokeWidth={2.2}
              strokeLinejoin="round"
            />
            <path
              d="M-11,0 L-7,3 L-11,6 M-5,7 L-2,8.5"
              fill="none"
              stroke="#ffffff"
              strokeWidth={1.4}
              strokeLinecap="round"
              strokeLinejoin="round"
            />
          </g>
        </g>

        {/* Bottom-right box */}
        <g
          className="animate-[terminal-box-split-right_3.2s_cubic-bezier(0.34,1.56,0.64,1)_infinite] motion-reduce:animate-none"
          style={{ transformOrigin: "60px 60px" }}
        >
          <g transform="translate(76, 70)">
            <polygon
              points="0,-18 16,-10 0,-2 -16,-10"
              fill="#ffffff"
              stroke="#0a0a0a"
              strokeWidth={2.2}
              strokeLinejoin="round"
            />
            <polygon
              points="-16,-10 0,-2 0,18 -16,10"
              fill="#d4d4d4"
              stroke="#0a0a0a"
              strokeWidth={2.2}
              strokeLinejoin="round"
            />
            <polygon
              points="0,-2 16,-10 16,10 0,18"
              fill="#171717"
              stroke="#ffffff"
              strokeWidth={2.2}
              strokeLinejoin="round"
            />
          </g>
        </g>

        {/* Top box */}
        <g
          className="animate-[terminal-box-split-top_3.2s_cubic-bezier(0.34,1.56,0.64,1)_infinite] motion-reduce:animate-none"
          style={{ transformOrigin: "60px 60px" }}
        >
          <g transform="translate(60, 46)">
            <polygon
              points="0,-18 16,-10 0,-2 -16,-10"
              fill="#ffffff"
              stroke="#0a0a0a"
              strokeWidth={2.2}
              strokeLinejoin="round"
            />
            <polygon
              points="-16,-10 0,-2 0,18 -16,10"
              fill="#171717"
              stroke="#ffffff"
              strokeWidth={2.2}
              strokeLinejoin="round"
            />
            <polygon
              points="0,-2 16,-10 16,10 0,18"
              fill="#e5e5e5"
              stroke="#0a0a0a"
              strokeWidth={2.2}
              strokeLinejoin="round"
            />
          </g>
        </g>
      </g>
    </svg>
  );
}
