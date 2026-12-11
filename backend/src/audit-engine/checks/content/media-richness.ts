import type { AuditCheck, SubPillarEvidenceRow, SubPillarFindingResult, SubPillarResult } from '../../types.js';
import { unavailableResult } from '../../types.js';
import { scoreSubPillar } from '../../scoring.js';
import type { StoreSnapshot } from '../../store-data/types.js';
import { formatCount, takeEvidenceSample } from '../seo/page-inventory.js';
import { DEFAULT_CHECK_SETTINGS } from '../../check-settings.js';

/**
 * ─── Content · Media richness ────────────────────────────────────────
 * Scores how many images each product carries.
 *
 * WHAT IS MEASURED
 * `Product.images` from the Admin API — the product's own media, which is what a product page
 * gallery renders.
 *
 * BANDS (status vocabulary matches contentTables.ts: Rich / Limited / No Video / Missing Media):
 *   0 images     Missing Media
 *   1-2 images   Limited
 *   3+ images    Rich
 *
 * Three is the threshold at which a gallery can show a product from more than one angle, which is
 * the practical difference between "there is a photo" and "I can see what I am buying". The
 * merchant may ask for more on the page's settings, and may ask for a video as well, which adds
 * the No Video band for a product with enough images and none.
 *
 * VIDEO
 * The `video` column comes from the type each media item reports (`mediaContentType`), so a video
 * hosted by Shopify and an embedded one both count. It reads "Not measured" where that could not be
 * settled — see SnapshotProduct.hasVideo. It changes the score only when the merchant asks for a
 * video, and a product whose videos could not be read is never reported as lacking one.
 */

const RICH = 'Rich';
const LIMITED = 'Limited';
const NO_VIDEO = 'No Video';
const MISSING_MEDIA = 'Missing Media';

export const mediaRichnessCheck: AuditCheck = {
  id: 'content.media-richness',
  pillar: 'content',
  subPillar: 'media-richness',

  execute(snapshot: StoreSnapshot): SubPillarResult {
    if (!snapshot.coverage.products) {
      return unavailableResult('media-richness', 'Rankvora AI could not read products from this store, so media coverage could not be checked.');
    }
    if (snapshot.products.length === 0) {
      return unavailableResult('media-richness', 'This store has no products to check.');
    }

    const settings = snapshot.settings ?? DEFAULT_CHECK_SETTINGS;
    const minImages = settings.mediaMinimumImages;
    const counts: Record<string, number> = { [RICH]: 0, [LIMITED]: 0, [NO_VIDEO]: 0, [MISSING_MEDIA]: 0 };
    const rows: SubPillarEvidenceRow[] = [];
    let totalImages = 0;
    let withVideo = 0;
    let videoUnknown = 0;

    for (const product of snapshot.products) {
      const images = product.images.length;
      const status = images === 0 ? MISSING_MEDIA
        : images < minImages ? LIMITED
        : settings.mediaVideoRequired && product.hasVideo === false ? NO_VIDEO
        : RICH;
      counts[status] += 1;
      totalImages += images;
      const video = product.hasVideo === true ? 'Yes' : product.hasVideo === false ? 'No' : 'Not measured';
      if (video === 'Yes') withVideo += 1;
      if (video === 'Not measured') videoUnknown += 1;

      rows.push({
        id: `product:${product.id}`,
        status,
        facet: status,
        cells: {
          product: product.title,
          // The product's first image as Shopify returned it (null when it has none). Not a column
          // of this check's table: the Products page reads it for the row's thumbnail, and this is
          // the one product check that records every product rather than one row per image.
          imageSrc: product.images[0]?.src ?? null,
          // When Shopify last recorded a change to the product (null when it did not say). Also for
          // the Products page, which lists it as "Last updated".
          updatedAt: product.updatedAt,
          images,
          video,
          gallery: images,
          recommendation:
            status === MISSING_MEDIA ? 'Add at least one product photo.'
            : status === LIMITED ? `Add more angles — aim for ${minImages}+ images.`
            : status === NO_VIDEO ? 'Add a short video of the product in use.'
            : '—',
        },
        current: { label: 'Images', value: String(images), meta: product.title },
      });
    }

    const analyzed = snapshot.products.length;
    const healthy = counts[RICH];
    const findings: SubPillarFindingResult[] = [];
    const lift = (n: number) => Math.round((n / analyzed) * 100);
    const videoSummary =
      videoUnknown === analyzed
        ? 'Video presence was not measured for these products.'
        : `${formatCount(withVideo)} have a video.${videoUnknown > 0 ? ` Video could not be determined for ${formatCount(videoUnknown)}.` : ''}`;

    if (counts[MISSING_MEDIA] > 0) {
      findings.push({
        title: 'Products with no images',
        severity: 'critical',
        affectedCount: counts[MISSING_MEDIA],
        affectedLabel: 'products',
        scoreLift: lift(counts[MISSING_MEDIA]),
        resolutionType: 'media',
        problem: `${formatCount(counts[MISSING_MEDIA])} products have no image at all.`,
        why: 'A product page without a photo is close to unsellable — shoppers will not buy what they cannot see, and the listing is ineligible for image-based surfaces like Google Shopping.',
        recommendation: 'Add at least one clear photo to every product.',
        evidence: [`${formatCount(counts[MISSING_MEDIA])} of ${formatCount(analyzed)} products have zero images.`],
        details: { issueType: MISSING_MEDIA },
      });
    }

    if (counts[LIMITED] > 0) {
      findings.push({
        title: 'Products with a thin gallery',
        severity: 'low',
        affectedCount: counts[LIMITED],
        affectedLabel: 'products',
        scoreLift: lift(counts[LIMITED]),
        resolutionType: 'media',
        problem: `${formatCount(counts[LIMITED])} products have fewer than ${minImages} images.`,
        why: 'One photo rarely answers scale, texture and fit questions, so shoppers hesitate or leave to research elsewhere.',
        recommendation: `Add additional angles, a scale reference and a detail shot — ${minImages} or more.`,
        evidence: [`${formatCount(counts[LIMITED])} of ${formatCount(analyzed)} products have 1-${minImages - 1} images.`],
        details: { issueType: LIMITED },
      });
    }

    if (counts[NO_VIDEO] > 0) {
      findings.push({
        title: 'Products with no video',
        severity: 'low',
        affectedCount: counts[NO_VIDEO],
        affectedLabel: 'products',
        scoreLift: lift(counts[NO_VIDEO]),
        resolutionType: 'media',
        problem: `${formatCount(counts[NO_VIDEO])} products have enough images but no video.`,
        why: 'A video shows size, movement and use in a way still images cannot, which answers questions a shopper would otherwise leave to find out.',
        recommendation: 'Add a short video to each, uploaded to Shopify or embedded from YouTube or Vimeo.',
        evidence: [`${formatCount(counts[NO_VIDEO])} of ${formatCount(analyzed)} products have no video, which this page's settings ask for.`],
        details: { issueType: NO_VIDEO },
      });
    }

    return {
      subPillar: 'media-richness',
      status: 'ok',
      score: scoreSubPillar(analyzed, healthy, findings),
      analyzedCount: analyzed,
      healthyCount: healthy,
      details: {
        status: 'ok',
        summary: `${formatCount(healthy)} of ${formatCount(analyzed)} products carry ${minImages} or more images${settings.mediaVideoRequired ? ' and are not missing a video' : ''}. ${videoSummary}`,
        healthChip: `${((healthy / analyzed) * 100).toFixed(1)}% healthy`,
        contextLabel: 'Average images',
        contextValue: `${(totalImages / analyzed).toFixed(1)} per product`,
        healthyStatus: RICH,
        evidenceRows: takeEvidenceSample(rows, RICH),
      },
      findings,
    };
  },
};
