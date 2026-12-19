import React from "react";
import { Composition } from "remotion";
import { ProductDemo, type ProductDemoProps } from "./ProductDemo";

const defaultProps: ProductDemoProps = {
  productName: "Your Product",
  tagline: "Clear, factual one-line value proposition.",
  features: [
    "Key feature 1 from product.yaml",
    "Key feature 2 from product.yaml",
    "Key feature 3 from product.yaml",
  ],
  footerUrl: "github.com/your-org/your-repo",
  brandColor: "#2563EB",
  primaryColor: "#111827",
  backgroundColor: "#FFFFFF",
};

export const RemotionRoot: React.FC = () => {
  return (
    <Composition
      id="ProductDemo"
      component={ProductDemo}
      durationInFrames={300}
      fps={30}
      width={1280}
      height={720}
      defaultProps={defaultProps}
    />
  );
};
