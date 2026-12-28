/**
 * Purpose: Authoritative application identity and version metadata.
 * Owner: Core application configuration.
 * Owns: Product name, short name, version, release stage.
 * Must not own: Tax-year rules, financial schema, user/business data.
 */
export const APP_METADATA = Object.freeze({
  productName: 'Yellow Hat Resale Inventory & Taxes',
  shortName: 'Yellow Hat Resale',
  version: '3.0.157',
  releaseStage: 'Schedule C working return and source documentation',
});