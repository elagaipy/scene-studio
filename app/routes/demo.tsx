import { useEffect, useRef, useState } from "react";
import type { HeadersFunction } from "react-router";
import "../styles/demo.css";

export const meta = () => [
  { title: "Explore a sample scene | Scene Studio" },
  {
    name: "description",
    content:
      "Explore a curated collection and a prepared room preview in the Scene Studio guided demo.",
  },
  { name: "robots", content: "noindex, nofollow" },
];

export const headers: HeadersFunction = () => ({
  "X-Robots-Tag": "noindex, nofollow",
  "Referrer-Policy": "no-referrer",
});

const pieces = [
  {
    name: "The ivory sofa",
    material: "Soft texture · curved silhouette",
    detail:
      "A soft, sculptural anchor for the room. Its warm ivory tone brings the wood and green accents together.",
    kind: "sofa",
    position: { left: "23%", top: "56%" },
  },
  {
    name: "The oak coffee table",
    material: "Natural grain · rounded edges",
    detail:
      "Low, rounded proportions keep the setting open. The natural wood adds warmth beside the textured upholstery.",
    kind: "table",
    position: { left: "49%", top: "76%" },
  },
  {
    name: "The olive-branch vase",
    material: "Ceramic form · organic detail",
    detail:
      "A simple ceramic vase and loose olive branches add height, movement and a quiet green accent.",
    kind: "vase",
    position: { left: "45%", top: "48%" },
  },
] as const;

const directions = [
  {
    name: "Quiet minimal",
    note: "Space to breathe. A few considered details.",
    brief:
      "Let the ivory sofa and rounded oak table lead. Keep accessories restrained, leave open space around the furniture, and use the olive branches as a single organic accent.",
    colors: ["#e8dfce", "#b99065", "#565b3d"],
  },
  {
    name: "Warm & layered",
    note: "Soft textures. A room that feels lived in.",
    brief:
      "Pair the ivory sofa with warm oak, soft woven textures and a few relaxed accessories. Carry the olive tones through the room for a comfortable, cohesive feeling.",
    colors: ["#d5b795", "#9d704e", "#6b6648"],
  },
  {
    name: "Organic calm",
    note: "Natural materials. Gentle, grounded tones.",
    brief:
      "Emphasize curved forms, natural oak grain and earthy ceramics. Keep the palette soft and grounded, with the olive branches connecting the collection to the outdoors.",
    colors: ["#d7d7bb", "#a6a586", "#526246"],
  },
] as const;

function Arrow({ back = false }: { back?: boolean }) {
  return (
    <svg
      width="18"
      height="18"
      viewBox="0 0 24 24"
      fill="none"
      aria-hidden="true"
      className={back ? "scene-demo-arrow-back" : undefined}
    >
      <path d="M4 12h15m-6-6 6 6-6 6" stroke="currentColor" strokeWidth="1.6" />
    </svg>
  );
}

function PieceIcon({ kind }: { kind: (typeof pieces)[number]["kind"] }) {
  return (
    <svg
      viewBox="0 0 48 48"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.4"
      aria-hidden="true"
    >
      {kind === "sofa" ? (
        <>
          <path d="M11 24V17a6 6 0 0 1 6-6h14a6 6 0 0 1 6 6v7M9 31v7m30-7v7M10 24h28" />
          <path d="M7 20a4 4 0 0 1 4 4v3h26v-3a4 4 0 0 1 8 0v8H3v-8a4 4 0 0 1 4-4Z" />
        </>
      ) : kind === "table" ? (
        <>
          <ellipse cx="24" cy="19" rx="20" ry="7" />
          <path d="M4 19v4c0 4 9 7 20 7s20-3 20-7v-4M12 28v10h6v-8m12 0v8h6V28" />
        </>
      ) : (
        <>
          <path d="M19 22c0 5-7 9-7 14a12 12 0 0 0 24 0c0-5-7-9-7-14ZM24 22V5m0 12L15 9m9 4 9-8" />
          <path d="M14 9c-5 0-5-5-5-5s5 0 5 5Zm19-4c0-4 5-4 5-4s0 4-5 4ZM24 9c-4 0-4-5-4-5s4 0 4 5Z" />
        </>
      )}
    </svg>
  );
}

export default function PublicDemo() {
  const [step, setStep] = useState(0);
  const [piece, setPiece] = useState(0);
  const [direction, setDirection] = useState(0);
  const heading = useRef<HTMLHeadingElement>(null);
  const moveFocus = useRef(false);

  useEffect(() => {
    if (moveFocus.current) {
      heading.current?.focus();
      moveFocus.current = false;
    }
  }, [step]);

  function goTo(next: number) {
    moveFocus.current = true;
    setStep(next);
  }

  function restart() {
    setPiece(0);
    setDirection(0);
    goTo(0);
  }

  const selectedDirection = directions[direction];
  const titles = [
    "Meet the collection.",
    "Set the mood.",
    "A scene, brought together.",
  ];

  return (
    <div className="scene-demo">
      <a className="scene-demo-skip" href="#sample-workspace">
        Skip to the sample demo
      </a>
      <header className="scene-demo-header">
        <a className="scene-demo-brand" href="/" aria-label="Scene Studio home">
          <img
            src="/brand/scene-studio-icon.png"
            width="44"
            height="44"
            alt=""
          />
          <span>Scene Studio</span>
        </a>
        <a className="scene-demo-home" href="/">
          <Arrow back /> Back to the website
        </a>
      </header>

      <main>
        <div className="scene-demo-intro">
          <p className="scene-demo-eyebrow">
            <span /> A guided sample
          </p>
          <h1>
            A little inspiration.
            <br />
            <em>A whole new perspective.</em>
          </h1>
          <p>
            Explore three pieces, choose a styling direction, and see how a
            collection can feel at home.
          </p>
        </div>

        <section
          className="scene-demo-workspace"
          id="sample-workspace"
          aria-label="Interactive sample walkthrough"
        >
          <div className="scene-demo-visual">
            <div className="scene-demo-room-heading">
              <span>The warm living collection</span>
              <span>01 / Living room</span>
            </div>
            <div
              className={`scene-demo-image-wrap${step === 2 ? " is-preview" : ""}`}
            >
              <img
                className="scene-demo-room-image"
                src="/brand/scene-studio-hero.webp"
                width="1536"
                height="1024"
                alt="Illustrative living room with a curved ivory sofa, rounded oak coffee table and a ceramic vase holding olive branches."
              />
              <span className="scene-demo-image-label">
                {step === 2
                  ? "Prepared sample preview"
                  : "Explore the sample room"}
              </span>
              {step !== 2 &&
                pieces.map((item, index) => (
                  <button
                    type="button"
                    className={`scene-demo-hotspot${piece === index ? " is-selected" : ""}`}
                    key={item.kind}
                    style={item.position}
                    aria-label={`Explore ${item.name.toLowerCase()}`}
                    aria-pressed={piece === index}
                    onClick={() => {
                      setPiece(index);
                      if (step !== 0) goTo(0);
                    }}
                  >
                    {index + 1}
                  </button>
                ))}
            </div>
            <div className="scene-demo-caption">
              <span className="scene-demo-caption-number">
                {step === 2 ? "SCENE 01" : "3 PIECES, ONE ROOM"}
              </span>
              <p>
                {step === 2
                  ? "This prepared illustration is the same for every direction. Your choice changes the sample brief, not the image."
                  : "Select a numbered detail or a piece from the collection to explore how it fits the room."}
              </p>
            </div>
          </div>

          <div className="scene-demo-controls">
            <ol className="scene-demo-progress" aria-label="Demo progress">
              {["Collection", "Direction", "Preview"].map((label, index) => (
                <li
                  key={label}
                  aria-current={step === index ? "step" : undefined}
                  className={index <= step ? "is-reached" : ""}
                >
                  <span>{index + 1}</span>
                  {label}
                </li>
              ))}
            </ol>

            <div className="scene-demo-step-content">
              <p className="scene-demo-step-label">STEP 0{step + 1}</p>
              <h2 ref={heading} tabIndex={-1}>
                {titles[step]}
              </h2>

              {step === 0 && (
                <>
                  <p className="scene-demo-step-intro">
                    A few thoughtful pieces can tell a beautiful story. Take a
                    closer look.
                  </p>
                  <div
                    className="scene-demo-pieces"
                    aria-label="Sample collection"
                  >
                    {pieces.map((item, index) => (
                      <button
                        type="button"
                        key={item.kind}
                        className={`scene-demo-piece${piece === index ? " is-selected" : ""}`}
                        aria-pressed={piece === index}
                        aria-describedby={
                          piece === index ? "scene-demo-piece-detail" : undefined
                        }
                        onClick={() => setPiece(index)}
                      >
                        <span className="scene-demo-piece-icon">
                          <PieceIcon kind={item.kind} />
                        </span>
                        <span className="scene-demo-piece-copy">
                          <strong>{item.name}</strong>
                          <span>{item.material}</span>
                        </span>
                        <span
                          className="scene-demo-piece-number"
                          aria-hidden="true"
                        >
                          0{index + 1}
                        </span>
                      </button>
                    ))}
                  </div>
                  <p
                    className="scene-demo-detail"
                    id="scene-demo-piece-detail"
                    aria-live="polite"
                    aria-atomic="true"
                  >
                    {pieces[piece].detail}
                  </p>
                </>
              )}

              {step === 1 && (
                <>
                  <p className="scene-demo-step-intro">
                    Choose a direction to shape your sample styling brief.
                  </p>
                  <fieldset className="scene-demo-directions">
                    <legend className="scene-demo-sr-only">
                      Styling direction
                    </legend>
                    {directions.map((item, index) => (
                      <label
                        key={item.name}
                        className={`scene-demo-direction${direction === index ? " is-selected" : ""}`}
                      >
                        <input
                          type="radio"
                          name="sample-direction"
                          value={item.name}
                          checked={direction === index}
                          onChange={() => setDirection(index)}
                        />
                        <span className="scene-demo-direction-copy">
                          <strong>{item.name}</strong>
                          <span>{item.note}</span>
                        </span>
                        <span
                          className="scene-demo-swatches"
                          aria-hidden="true"
                        >
                          {item.colors.map((color) => (
                            <span
                              key={color}
                              style={{ backgroundColor: color }}
                            />
                          ))}
                        </span>
                      </label>
                    ))}
                  </fieldset>
                  <p className="scene-demo-detail">
                    This walkthrough uses one prepared image. Different
                    directions change the brief below the preview.
                  </p>
                </>
              )}

              {step === 2 && (
                <>
                  <p className="scene-demo-step-intro">
                    The same collection, seen in context. A starting point for
                    imagining your own space.
                  </p>
                  <div className="scene-demo-brief">
                    <p className="scene-demo-step-label">YOUR SAMPLE BRIEF</p>
                    <h3>{selectedDirection.name}</h3>
                    <p>{selectedDirection.brief}</p>
                    <div className="scene-demo-brief-pieces">
                      <span>Ivory sofa</span>
                      <span>Oak table</span>
                      <span>Olive branches</span>
                    </div>
                  </div>
                  <p className="scene-demo-result-note" role="status">
                    Sample preview opened. No image was generated and no usage
                    was charged.
                  </p>
                </>
              )}
            </div>

            <div className="scene-demo-actions">
              {step > 0 && (
                <button
                  type="button"
                  className="scene-demo-back"
                  onClick={() => goTo(step - 1)}
                >
                  <Arrow back /> Back
                </button>
              )}
              <button
                type="button"
                className="scene-demo-primary"
                onClick={() => (step === 2 ? restart() : goTo(step + 1))}
              >
                {step === 0
                  ? "Choose a direction"
                  : step === 1
                    ? "View sample preview"
                    : "Explore again"}
                <Arrow />
              </button>
            </div>
            <p className="scene-demo-disclosure">
              A free sample walkthrough. No uploads, AI requests or checkout.
            </p>
          </div>
        </section>

        <section
          className="scene-demo-next"
          aria-labelledby="scene-demo-next-title"
        >
          <div>
            <p className="scene-demo-eyebrow">TAKE A CLOSER LOOK</p>
            <h2 id="scene-demo-next-title">Explore it on Shopify.</h2>
            <p>
              Visit our development storefront to see the shopping environment.
              Shopify asks for a visitor password.
            </p>
          </div>
          <a
            className="scene-demo-store-link"
            href="https://scene-studio-development.myshopify.com/"
            target="_blank"
            rel="noopener noreferrer"
          >
            <span>
              Open Shopify demo store
              <small>Password protected · opens a new tab</small>
            </span>
            <Arrow />
          </a>
        </section>
      </main>

      <footer className="scene-demo-footer">
        <span>Scene Studio</span>
        <p>Thoughtfully styled. Clearly imagined.</p>
        <a href="/">
          Back to the website <Arrow />
        </a>
      </footer>
    </div>
  );
}
