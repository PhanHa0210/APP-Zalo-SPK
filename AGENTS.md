# APP-Zalo-SPK project instructions

## UI and design system

- Start with the [UI reference](docs/ui-design-system.md). Reuse Button, Input, VietnameseDateInput, Card, toolbar/tab styles and message display components before creating a screen-specific control.
- The only raw brand color is the `--brand` token in `app/globals.css`. Derive tints, borders, ink, and focus from CSS variables; do not hardcode pinks in screens. Status colors are semantic tokens, separate from the brand.
- Add genuine new button/panel variants in the shared UI component and update the reference. Do not invent a one-off height, radius, pink shade, or text shadow. Use the default Button for solid brand pink: white text, nested labels and icons, with no shadow. Use dark text for pale pink, outline and navigation states.
- Keep the floating top navigation and the flat underlined view tabs visually distinct. Match the current screen's layout and status language. Short selector labels are not approved Zalo template names or bodies.
- Check desktop, narrow mobile, and keyboard focus/activation using synthetic fixtures. Check the same action/state as the user's example; never exercise production sends or expose patient data when verifying a styling change.
