/**
 * DesignForge AI — Multi-Brand Theming & Variable Mode Matrix Engine
 * Conforms to Roadmap Milestone 1 (Q1 2027)
 * Enables multi-brand token collections, frame-level variable mode overrides,
 * and live side-by-side multi-brand preview matrix generation.
 */

import { generateDSId } from './types.js';
import { createNode } from '../document.js';

export const STANDARD_BRAND_THEMES = {
  B2B_DARK: {
    id: 'theme_b2b_dark',
    name: 'B2B Enterprise Dark',
    category: 'enterprise',
    modeId: 'mode_dark',
    tokens: {
      'color.bg.canvas': '#0f172a',
      'color.bg.surface': '#1e293b',
      'color.bg.surface.raised': '#334155',
      'color.text.primary': '#f8fafc',
      'color.text.secondary': '#94a3b8',
      'color.border.subtle': '#334155',
      'color.brand.primary': '#2563eb',
      'color.brand.hover': '#1d4ed8',
      'radius.sm': '4px',
      'radius.md': '8px',
      'radius.lg': '12px'
    }
  },
  B2C_LIGHT: {
    id: 'theme_b2c_light',
    name: 'B2C Consumer Light',
    category: 'consumer',
    modeId: 'mode_light',
    tokens: {
      'color.bg.canvas': '#ffffff',
      'color.bg.surface': '#f8fafc',
      'color.bg.surface.raised': '#ffffff',
      'color.text.primary': '#0f172a',
      'color.text.secondary': '#475569',
      'color.border.subtle': '#e2e8f0',
      'color.brand.primary': '#6366f1',
      'color.brand.hover': '#4f46e5',
      'radius.sm': '8px',
      'radius.md': '14px',
      'radius.lg': '20px'
    }
  },
  HIGH_CONTRAST: {
    id: 'theme_high_contrast',
    name: 'High-Contrast Accessibility',
    category: 'accessibility',
    modeId: 'mode_hc',
    tokens: {
      'color.bg.canvas': '#000000',
      'color.bg.surface': '#0a0a0a',
      'color.bg.surface.raised': '#171717',
      'color.text.primary': '#ffffff',
      'color.text.secondary': '#ffff00',
      'color.border.subtle': '#ffffff',
      'color.brand.primary': '#00ffff',
      'color.brand.hover': '#38bdf8',
      'radius.sm': '2px',
      'radius.md': '4px',
      'radius.lg': '6px'
    }
  },
  FINTECH_MIDNIGHT: {
    id: 'theme_fintech_midnight',
    name: 'FinTech Midnight Teal',
    category: 'fintech',
    modeId: 'mode_fintech',
    tokens: {
      'color.bg.canvas': '#071318',
      'color.bg.surface': '#0c1f26',
      'color.bg.surface.raised': '#132c35',
      'color.text.primary': '#ecfeff',
      'color.text.secondary': '#67e8f9',
      'color.border.subtle': '#155e75',
      'color.brand.primary': '#06b6d4',
      'color.brand.hover': '#0891b2',
      'radius.sm': '6px',
      'radius.md': '10px',
      'radius.lg': '16px'
    }
  }
};

export class MultiBrandThemingEngine {
  constructor(registry) {
    this.registry = registry;
    this.brandThemes = new Map(Object.entries(STANDARD_BRAND_THEMES));
  }

  /**
   * Register a custom brand theme
   */
  registerBrandTheme(themeKey, themeConfig) {
    if (!themeConfig || !themeConfig.name || !themeConfig.tokens) {
      throw new Error('Invalid brand theme configuration');
    }
    const id = themeConfig.id || `theme_${generateDSId()}`;
    const normalized = {
      ...themeConfig,
      id,
      tokens: { ...themeConfig.tokens }
    };
    this.brandThemes.set(themeKey, normalized);
    return normalized;
  }

  /**
   * Get all registered brand themes
   */
  getAvailableBrands() {
    return Array.from(this.brandThemes.entries()).map(([key, theme]) => ({
      key,
      ...theme
    }));
  }

  /**
   * Assign a variable mode override directly to a Frame node
   */
  setFrameVariableMode(frameNode, collectionId, modeId) {
    if (!frameNode || frameNode.type !== 'frame') {
      throw new Error('Variable modes can only be assigned to Frame nodes');
    }
    if (!frameNode.variableModes) {
      frameNode.variableModes = {};
    }
    frameNode.variableModes[collectionId] = modeId;
    return frameNode;
  }

  /**
   * Resolve an individual node's property value considering active brand theme overrides
   */
  resolvePropertyWithBrand(propertyKey, defaultValue, brandTheme) {
    if (!brandTheme || !brandTheme.tokens) return defaultValue;
    return brandTheme.tokens[propertyKey] || defaultValue;
  }

  /**
   * Clones a root frame and transforms its visual properties to match the specified Brand Theme
   */
  applyBrandToFrameHierarchy(rootFrame, brandTheme) {
    const clone = JSON.parse(JSON.stringify(rootFrame));
    clone.id = `frame_${brandTheme.id}_${Date.now()}_${Math.floor(Math.random() * 1000)}`;
    clone.name = `[${brandTheme.name}] ${rootFrame.name}`;

    const updateNodeColors = (node) => {
      // Background / Fills
      if (node.style && Array.isArray(node.style.fills)) {
        node.style.fills = node.style.fills.map(fill => {
          if (fill.type === 'solid') {
            if (node.type === 'frame' && node.id === clone.id) {
              return { ...fill, color: brandTheme.tokens['color.bg.canvas'] || fill.color };
            }
            if (node.name.toLowerCase().includes('card') || node.name.toLowerCase().includes('panel') || node.name.toLowerCase().includes('container')) {
              return { ...fill, color: brandTheme.tokens['color.bg.surface'] || fill.color };
            }
            if (node.name.toLowerCase().includes('btn') || node.name.toLowerCase().includes('button') || node.name.toLowerCase().includes('primary')) {
              return { ...fill, color: brandTheme.tokens['color.brand.primary'] || fill.color };
            }
          }
          return fill;
        });
      }

      // Strokes & Borders
      if (node.style && Array.isArray(node.style.strokes)) {
        node.style.strokes = node.style.strokes.map(str => ({
          ...str,
          color: brandTheme.tokens['color.border.subtle'] || str.color
        }));
      }

      // Corner Radius
      if (node.style && typeof node.style.cornerRadius === 'number') {
        const rawRadius = parseInt(brandTheme.tokens['radius.md'] || '8', 10);
        node.style.cornerRadius = rawRadius;
      }

      // Text colors
      if (node.type === 'text' && node.text) {
        if (node.name.toLowerCase().includes('title') || node.name.toLowerCase().includes('heading') || node.text.fontWeight >= 600) {
          node.text.color = brandTheme.tokens['color.text.primary'] || node.text.color;
        } else {
          node.text.color = brandTheme.tokens['color.text.secondary'] || node.text.color;
        }
      }

      // Recurse children
      if (Array.isArray(node.children)) {
        node.children.forEach(updateNodeColors);
      }
    };

    updateNodeColors(clone);
    return clone;
  }

  /**
   * Generates a multi-brand comparison matrix (Side-by-side artboards)
   * on the canvas for instant evaluation across 3+ brand themes.
   */
  generateMultiBrandMatrix(sourceFrame, brandKeys = ['B2B_DARK', 'B2C_LIGHT', 'HIGH_CONTRAST'], startX = null, startY = null) {
    if (!sourceFrame) throw new Error('Source frame is required to generate matrix');

    const gutter = 80;
    const originX = startX !== null ? startX : (sourceFrame.transform?.x || 0) + (sourceFrame.transform?.width || 1440) + gutter;
    const originY = startY !== null ? startY : (sourceFrame.transform?.y || 80);

    const generatedFrames = [];

    brandKeys.forEach((key, index) => {
      const theme = this.brandThemes.get(key) || STANDARD_BRAND_THEMES[key];
      if (!theme) return;

      const brandedFrame = this.applyBrandToFrameHierarchy(sourceFrame, theme);
      brandedFrame.transform = {
        ...brandedFrame.transform,
        x: originX + index * ((sourceFrame.transform?.width || 1440) + gutter),
        y: originY
      };
      generatedFrames.push({
        brandKey: key,
        brandTheme: theme,
        frame: brandedFrame
      });
    });

    return {
      sourceFrameId: sourceFrame.id,
      generatedCount: generatedFrames.length,
      matrixFrames: generatedFrames
    };
  }

  /**
   * Export brand themes to CSS variables dictionary
   */
  exportBrandCssTokens(brandKey) {
    const theme = this.brandThemes.get(brandKey) || STANDARD_BRAND_THEMES[brandKey];
    if (!theme) throw new Error(`Unknown brand theme: ${brandKey}`);

    let css = `/* Brand Theme: ${theme.name} */\n:root[data-brand="${theme.id}"] {\n`;
    for (const [tokenName, tokenVal] of Object.entries(theme.tokens)) {
      const cssVar = '--' + tokenName.replace(/\./g, '-');
      css += `  ${cssVar}: ${tokenVal};\n`;
    }
    css += `}\n`;
    return css;
  }
}
