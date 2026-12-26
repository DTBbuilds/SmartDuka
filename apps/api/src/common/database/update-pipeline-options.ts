import { version } from 'mongoose';

/**
 * Mongoose 9 requires explicit opt-in for static update pipelines. Keep
 * Mongoose 8 on its existing behavior and never enable pipelines globally.
 * The targeted schemas already have timestamps enabled.
 */
export const verifiedUpdatePipelineOptions = {
  timestamps: true,
  ...(Number(version.split('.')[0]) >= 9 ? { updatePipeline: true } : {}),
};
