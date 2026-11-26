---
description: "Accessibility standards - color contrast, readability, WCAG compliance"
globs: "**/*.tsx,**/*.css"
alwaysApply: false
---

# Accessibility Standards

## Color Contrast (CRITICAL)

**ALWAYS ensure sufficient contrast between text and backgrounds.**

### Minimum Contrast Ratios (WCAG 2.1 AA)
- **Normal text**: 4.5:1 minimum
- **Large text** (18pt+ or 14pt+ bold): 3:1 minimum
- **UI components** (buttons, form borders): 3:1 minimum

### Common Mistakes to Avoid

❌ **BAD** - Unreadable combinations:
- White text on light gray (#999999, #CCCCCC)
- Black text on dark blue (#1a237e, #0d47a1)
- Dark gray text on medium gray backgrounds

✅ **GOOD** - High contrast combinations:
- White text (#FFFFFF) on dark backgrounds (#1168BD, #000000, #333333)
- Black text (#000000) on light backgrounds (#FFFFFF, #F5F5F5, #999999)
- Dark text (#1a1a1a) on white/light gray

### Quick Reference Table

| Background Color | Safe Text Colors |
|-----------------|------------------|
| **White** (#FFFFFF, #F5F5F5) | Black (#000000), Dark Gray (#333333), Navy (#1168BD) |
| **Light Gray** (#CCCCCC, #999999) | Black (#000000), Dark Gray (#1a1a1a) |
| **Medium Gray** (#666666, #555555) | White (#FFFFFF) |
| **Dark Colors** (#1168BD, #333333, #000000) | White (#FFFFFF) |
| **Dark Blue** (#1168BD) | White (#FFFFFF) only |
| **Navy** (#1a237e, #08427B) | White (#FFFFFF) only |

## When Creating Diagrams

When working with diagrams (`.drawio`, Mermaid, etc.):

1. **Use standard color palettes** with proven contrast
2. **Test readability** at actual display size
3. **Prefer black text on light backgrounds** for external systems
4. **Use white text only on sufficiently dark backgrounds** (C4 blue #1168BD, black, dark gray)

### C4 Diagram Standards
- **Our systems**: #1168BD (C4 blue) with white text ✅
- **External systems**: #999999 (medium gray) with black text ✅
- **Database**: #23A3DD (cyan) with white text ✅
- **Actors**: #08427B (dark blue) with black text ✅

## When Writing UI Code

```tsx
// ❌ BAD - Poor contrast
<div className="bg-gray-300 text-gray-400">Unreadable</div>
<button className="bg-blue-900 text-blue-700">Can't see this</button>

// ✅ GOOD - High contrast
<div className="bg-gray-100 text-gray-900">Readable</div>
<button className="bg-blue-600 text-white">Clear button</button>
```

## Testing Contrast

Before finalizing any visual work:
1. **Preview at actual size** - zoom out to real usage scale
2. **Check in different lighting** - would it work in bright sunlight?
3. **Use contrast checkers** - WebAIM, browser DevTools
4. **If in doubt, increase contrast** - err on the side of readability

## Resources

- **WebAIM Contrast Checker**: https://webaim.org/resources/contrastchecker/
- **WCAG 2.1 Guidelines**: https://www.w3.org/WAI/WCAG21/quickref/#contrast-minimum
- **Chrome DevTools**: Inspect element → Accessibility pane shows contrast ratio
