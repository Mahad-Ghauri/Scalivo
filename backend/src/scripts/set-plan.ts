import mongoose from 'mongoose';
import { PLAN, PLANS, TRIAL_DAYS, effectivePlan, type Plan } from '@scalivo/shared';
import { env } from '../config/env.js';
import { Business } from '../models/Business.js';

/**
 * Changes a business's plan while billing is manual.
 *
 *   cd backend
 *   pnpm exec tsx --env-file=.env src/scripts/set-plan.ts <slug> <growth|pro> [--trial[=days] | --end-trial]
 *   pnpm exec tsx --env-file=.env src/scripts/set-plan.ts <slug>          # show only
 *
 * --trial      start a Pro trial of TRIAL_DAYS (or the given number of days) from now
 * --end-trial  end any running trial now
 * neither      the trial is left as it is
 */

const [slug, planArg, flag] = process.argv.slice(2);

function usage(message: string): never {
  console.error(`${message}\nusage: set-plan.ts <slug> [growth|pro] [--trial[=days] | --end-trial]`);
  process.exit(1);
}

async function main() {
  if (!slug) usage('slug required');
  if (planArg && !Object.values(PLAN).includes(planArg as Plan)) usage(`unknown plan '${planArg}'`);

  await mongoose.connect(env.MONGO_URI);
  const business = await Business.findOne({ slug });
  if (!business) usage(`no business with slug '${slug}'`);

  if (planArg) {
    business.plan = planArg as Plan;
    business.planUpdatedAt = new Date();
    if (flag === '--end-trial') business.trialEndsAt = null;
    else if (flag?.startsWith('--trial')) {
      const days = flag.includes('=') ? Number(flag.split('=')[1]) : TRIAL_DAYS;
      if (!Number.isInteger(days) || days < 1 || days > 90) usage('trial days must be 1-90');
      business.trialEndsAt = new Date(Date.now() + days * 86_400_000);
    } else if (flag) usage(`unknown option '${flag}'`);
    await business.save();
  }

  const state = { plan: (business.plan ?? null) as Plan | null, trialEndsAt: business.trialEndsAt ?? null };
  console.log(`\n  ${business.name} (${slug})`);
  console.log(`  stored plan    ${state.plan ?? '(none: predates plans, treated as Pro)'}`);
  console.log(`  trial ends     ${state.trialEndsAt?.toISOString() ?? '-'}`);
  console.log(`  effective plan ${PLANS[effectivePlan(state)].name}\n`);
}

main()
  .catch((err) => {
    console.error(err);
    process.exitCode = 1;
  })
  .finally(() => mongoose.disconnect());
