import React from "react";
import {
  AbsoluteFill,
  Sequence,
  interpolate,
  spring,
  useCurrentFrame,
  useVideoConfig,
} from "remotion";

export interface ProductDemoProps {
  productName: string;
  tagline: string;
  features: string[];
  footerUrl?: string;
  brandColor: string;
  primaryColor: string;
  backgroundColor: string;
}

const TitleScene: React.FC<{
  productName: string;
  tagline: string;
  brandColor: string;
  primaryColor: string;
  backgroundColor: string;
}> = ({ productName, tagline, brandColor, primaryColor, backgroundColor }) => {
  const frame = useCurrentFrame();
  const { fps } = useVideoConfig();
  const scale = spring({ frame, fps, config: { damping: 14 } });
  const opacity = interpolate(frame, [0, 18], [0, 1], { extrapolateRight: "clamp" });

  return (
    <AbsoluteFill
      style={{
        backgroundColor,
        justifyContent: "center",
        alignItems: "flex-start",
        padding: 96,
        fontFamily: 'system-ui, -apple-system, "Segoe UI", sans-serif',
      }}
    >
      <div
        style={{
          width: 72,
          height: 12,
          borderRadius: 999,
          backgroundColor: brandColor,
          marginBottom: 28,
        }}
      />
      <h1
        style={{
          fontSize: 78,
          fontWeight: 800,
          color: primaryColor,
          margin: 0,
          transform: `scale(${scale})`,
          transformOrigin: "left center",
        }}
      >
        {productName}
      </h1>
      <p
        style={{
          fontSize: 34,
          lineHeight: 1.35,
          color: primaryColor,
          opacity: opacity * 0.8,
          marginTop: 24,
          maxWidth: 960,
        }}
      >
        {tagline}
      </p>
    </AbsoluteFill>
  );
};

const FeaturesScene: React.FC<{
  features: string[];
  brandColor: string;
  primaryColor: string;
  backgroundColor: string;
}> = ({ features, brandColor, primaryColor, backgroundColor }) => {
  const frame = useCurrentFrame();

  return (
    <AbsoluteFill
      style={{
        backgroundColor,
        justifyContent: "center",
        padding: 96,
        fontFamily: 'system-ui, -apple-system, "Segoe UI", sans-serif',
      }}
    >
      <div style={{ display: "flex", flexDirection: "column", gap: 28 }}>
        {features.slice(0, 4).map((feature, idx) => {
          const start = idx * 14;
          const opacity = interpolate(frame, [start, start + 15], [0, 1], {
            extrapolateLeft: "clamp",
            extrapolateRight: "clamp",
          });
          const translateY = interpolate(frame, [start, start + 15], [20, 0], {
            extrapolateLeft: "clamp",
            extrapolateRight: "clamp",
          });
          return (
            <div
              key={`${idx}-${feature}`}
              style={{
                display: "flex",
                alignItems: "center",
                gap: 20,
                opacity,
                transform: `translateY(${translateY}px)`,
              }}
            >
              <div
                style={{
                  width: 18,
                  height: 18,
                  borderRadius: 5,
                  backgroundColor: brandColor,
                  flexShrink: 0,
                }}
              />
              <span style={{ fontSize: 34, fontWeight: 600, color: primaryColor }}>
                {feature}
              </span>
            </div>
          );
        })}
      </div>
    </AbsoluteFill>
  );
};

const OutroScene: React.FC<{
  productName: string;
  footerUrl?: string;
  brandColor: string;
  primaryColor: string;
  backgroundColor: string;
}> = ({ productName, footerUrl, brandColor, primaryColor, backgroundColor }) => {
  const frame = useCurrentFrame();
  const opacity = interpolate(frame, [0, 18], [0, 1], { extrapolateRight: "clamp" });

  return (
    <AbsoluteFill
      style={{
        backgroundColor: primaryColor,
        color: backgroundColor,
        justifyContent: "center",
        alignItems: "center",
        fontFamily: 'system-ui, -apple-system, "Segoe UI", sans-serif',
        opacity,
      }}
    >
      <div
        style={{
          padding: "10px 24px",
          borderRadius: 999,
          backgroundColor: brandColor,
          color: primaryColor,
          fontSize: 22,
          fontWeight: 800,
          marginBottom: 24,
        }}
      >
        {productName}
      </div>
      {footerUrl ? (
        <div style={{ fontSize: 36, fontWeight: 600 }}>{footerUrl}</div>
      ) : null}
    </AbsoluteFill>
  );
};

export const ProductDemo: React.FC<ProductDemoProps> = (props) => {
  return (
    <AbsoluteFill>
      <Sequence from={0} durationInFrames={100}>
        <TitleScene
          productName={props.productName}
          tagline={props.tagline}
          brandColor={props.brandColor}
          primaryColor={props.primaryColor}
          backgroundColor={props.backgroundColor}
        />
      </Sequence>
      <Sequence from={100} durationInFrames={120}>
        <FeaturesScene
          features={props.features}
          brandColor={props.brandColor}
          primaryColor={props.primaryColor}
          backgroundColor={props.backgroundColor}
        />
      </Sequence>
      <Sequence from={220} durationInFrames={80}>
        <OutroScene
          productName={props.productName}
          footerUrl={props.footerUrl}
          brandColor={props.brandColor}
          primaryColor={props.primaryColor}
          backgroundColor={props.backgroundColor}
        />
      </Sequence>
    </AbsoluteFill>
  );
};
