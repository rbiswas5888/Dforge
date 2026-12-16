/**
 * DesignForge AI — Native Jetpack Compose (Android) Code Compiler
 * Conforms to Roadmap Milestone 6 (Q2 2027)
 * Translates Canonical Design IR / Canvas Scene Graph into idiomatic Kotlin Jetpack Compose code.
 */

export class JetpackComposeCompiler {
  constructor(document, options = {}) {
    this.doc = document;
    this.packageName = options.packageName || 'ai.designforge.generated';
  }

  /**
   * Compiles the active canvas page / frames into a complete Jetpack Compose module
   */
  compile() {
    const page = this.doc.pages?.[0];
    if (!page) {
      return {
        success: false,
        files: {},
        error: 'No frames found in document to compile to Jetpack Compose'
      };
    }

    this.pageNodes = page.nodes || {};

    let rootFrames = [];
    if (Array.isArray(page.children) && page.children.length > 0) {
      rootFrames = page.children.filter(n => n && n.type === 'frame');
    } else if (Array.isArray(page.rootIds) && page.nodes) {
      rootFrames = page.rootIds.map(id => page.nodes[id]).filter(n => n && n.type === 'frame');
    } else if (page.nodes) {
      rootFrames = Object.values(page.nodes).filter(n => n && n.type === 'frame' && !n.parentId);
    }

    if (rootFrames.length === 0 && page.nodes) {
      const anyFrame = Object.values(page.nodes).find(n => n && n.type === 'frame');
      if (anyFrame) rootFrames = [anyFrame];
    }

    if (rootFrames.length === 0) {
      return {
        success: false,
        files: {},
        error: 'No frames found in document to compile to Jetpack Compose'
      };
    }

    const files = {};

    // 1. Design Tokens Kotlin Theme File
    files['ThemeTokens.kt'] = this.compileComposeTokens(this.doc.tokens);

    // 2. Compile each Root Frame into a distinct Composable Function
    rootFrames.forEach(frame => {
      let composableName = this.sanitizeKotlinIdentifier(frame.name || 'Artboard');
      if (!composableName.endsWith('Screen')) composableName += 'Screen';
      files[`${composableName}.kt`] = this.compileFrameToComposable(frame, composableName);
    });

    return {
      success: true,
      target: 'jetpack-compose-android',
      filesCount: Object.keys(files).length,
      files
    };
  }

  compileComposeTokens(tokens = {}) {
    let kt = `package ${this.packageName}.ui.theme\n\nimport androidx.compose.ui.graphics.Color\nimport androidx.compose.ui.unit.dp\n\nobject DesignForgeTokens {\n    object Colors {\n`;

    let flatTokens = {};
    if (Array.isArray(tokens)) {
      tokens.forEach(group => {
        if (Array.isArray(group.tokens)) {
          group.tokens.forEach(t => { if (t && t.name) flatTokens[t.name] = t; });
        } else if (group && group.name) {
          flatTokens[group.name] = group;
        }
      });
    } else if (typeof tokens === 'object' && tokens !== null) {
      flatTokens = tokens;
    }

    const tokenEntries = Object.entries(flatTokens);
    tokenEntries.forEach(([key, tok]) => {
      if (tok && typeof tok.value === 'string' && tok.value.startsWith('#')) {
        const propName = this.sanitizeKotlinProperty(key);
        const hexVal = this.hexToComposeColor(tok.value);
        kt += `        val ${propName} = Color(${hexVal})\n`;
      }
    });

    kt += `    }\n\n    object Radius {\n`;
    tokenEntries.forEach(([key, tok]) => {
      if (tok && (tok.type === 'dimension' || typeof tok.value === 'number')) {
        const propName = this.sanitizeKotlinProperty(key);
        const val = typeof tok.value === 'number' ? tok.value : parseInt(tok.value, 10) || 8;
        kt += `        val ${propName} = ${val}.dp\n`;
      }
    });

    kt += `    }\n}\n`;
    return kt;
  }

  compileFrameToComposable(frame, composableName) {
    let kt = `package ${this.packageName}.ui\n\n` +
      `import androidx.compose.foundation.background\n` +
      `import androidx.compose.foundation.border\n` +
      `import androidx.compose.foundation.layout.*\n` +
      `import androidx.compose.foundation.shape.RoundedCornerShape\n` +
      `import androidx.compose.material3.Text\n` +
      `import androidx.compose.runtime.Composable\n` +
      `import androidx.compose.ui.Alignment\n` +
      `import androidx.compose.ui.Modifier\n` +
      `import androidx.compose.ui.draw.clip\n` +
      `import androidx.compose.ui.draw.shadow\n` +
      `import androidx.compose.ui.graphics.Color\n` +
      `import androidx.compose.ui.text.font.FontWeight\n` +
      `import androidx.compose.ui.tooling.preview.Preview\n` +
      `import androidx.compose.ui.unit.dp\n` +
      `import androidx.compose.ui.unit.sp\n\n` +
      `@Composable\n` +
      `fun ${composableName}(modifier: Modifier = Modifier) {\n`;

    kt += this.renderNodeCompose(frame, 1);
    kt += `}\n\n@Preview(showBackground = true, widthDp = ${frame.transform?.width || 1440}, heightDp = ${frame.transform?.height || 900})\n` +
      `@Composable\n` +
      `fun ${composableName}Preview() {\n` +
      `    ${composableName}()\n` +
      `}\n`;

    return kt;
  }

  renderNodeCompose(node, indentLevel = 1) {
    const pad = '    '.repeat(indentLevel);
    if (!node) return `${pad}// Empty\n`;

    if (node.type === 'text') {
      const textContent = (node.text?.content || 'Text').replace(/"/g, '\\"');
      const fontSize = node.text?.fontSize || 14;
      const fontWeight = this.mapComposeFontWeight(node.text?.fontWeight);
      const fontColor = this.hexToComposeColor(node.text?.color || '#000000');

      return `${pad}Text(\n` +
        `${pad}    text = "${textContent}",\n` +
        `${pad}    fontSize = ${fontSize}.sp,\n` +
        `${pad}    fontWeight = ${fontWeight},\n` +
        `${pad}    color = Color(${fontColor})\n` +
        `${pad})\n`;
    }

    if (node.type === 'frame') {
      const layoutMode = node.layout?.mode;
      const gap = node.layout?.gap || 0;
      const isHorizontal = layoutMode === 'stack-horizontal';
      const isVertical = layoutMode === 'stack-vertical';

      let container = isHorizontal ? `Row` : isVertical ? `Column` : `Box`;
      let params = [];

      if (isHorizontal && gap > 0) {
        params.push(`horizontalArrangement = Arrangement.spacedBy(${gap}.dp)`);
      } else if (isVertical && gap > 0) {
        params.push(`verticalArrangement = Arrangement.spacedBy(${gap}.dp)`);
      }

      // Modifiers
      let modifiers = [`Modifier`];
      const w = node.transform?.width;
      const h = node.transform?.height;
      if (w && h) {
        modifiers.push(`width(${w}.dp)`);
        modifiers.push(`height(${h}.dp)`);
      }

      // Background fill
      const solidFill = node.style?.fills?.find(f => f.type === 'solid');
      if (solidFill) {
        modifiers.push(`background(Color(${this.hexToComposeColor(solidFill.color)}))`);
      }

      // Corner radius
      if (node.style?.cornerRadius) {
        modifiers.push(`clip(RoundedCornerShape(${node.style.cornerRadius}.dp))`);
      }

      // Border
      const stroke = node.style?.strokes?.[0];
      if (stroke) {
        modifiers.push(`border(${stroke.width || 1}.dp, Color(${this.hexToComposeColor(stroke.color || '#cccccc')}), RoundedCornerShape(${node.style?.cornerRadius || 0}.dp))`);
      }

      // Shadow
      const shadow = node.style?.shadows?.[0];
      if (shadow) {
        modifiers.push(`shadow(elevation = ${shadow.blur || 4}.dp, shape = RoundedCornerShape(${node.style?.cornerRadius || 0}.dp))`);
      }

      params.unshift(`modifier = ${modifiers.join('.')}`);

      let result = `${pad}${container}(\n${pad}    ${params.join(',\n' + pad + '    ')}\n${pad}) {\n`;

      const children = (Array.isArray(node.children) && node.children.length > 0)
        ? node.children
        : (Array.isArray(node.childIds) ? node.childIds.map(id => this.pageNodes?.[id]).filter(Boolean) : []);

      if (children.length > 0) {
        children.forEach(child => {
          result += this.renderNodeCompose(child, indentLevel + 1);
        });
      }

      result += `${pad}}\n`;
      return result;
    }

    // Default Box
    const fill = node.style?.fills?.[0]?.color || '#3b82f6';
    return `${pad}Box(\n` +
      `${pad}    modifier = Modifier\n` +
      `${pad}        .size(${node.transform?.width || 100}.dp, ${node.transform?.height || 40}.dp)\n` +
      `${pad}        .background(Color(${this.hexToComposeColor(fill)}))\n` +
      `${pad})\n`;
  }

  mapComposeFontWeight(weight) {
    if (!weight) return 'FontWeight.Normal';
    if (weight >= 800) return 'FontWeight.Black';
    if (weight >= 700) return 'FontWeight.Bold';
    if (weight >= 600) return 'FontWeight.SemiBold';
    if (weight >= 500) return 'FontWeight.Medium';
    return 'FontWeight.Normal';
  }

  hexToComposeColor(hex) {
    const clean = (hex || '#000000').replace('#', '');
    let fullHex = clean.length === 3 ? clean.split('').map(c => c + c).join('') : clean;
    if (fullHex.length === 6) fullHex = 'FF' + fullHex;
    return `0x${fullHex.toUpperCase()}`;
  }

  sanitizeKotlinIdentifier(name) {
    const cleaned = (name || 'Screen').replace(/[^a-zA-Z0-9]/g, '');
    const capitalized = cleaned.charAt(0).toUpperCase() + cleaned.slice(1);
    return /^[A-Z]/.test(capitalized) ? capitalized : `Screen${capitalized}`;
  }

  sanitizeKotlinProperty(name) {
    return (name || 'prop').replace(/[^a-zA-Z0-9]/g, '_').toLowerCase();
  }
}
