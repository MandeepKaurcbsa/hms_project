const User = require('../models/userModel');
const Order = require('../models/orderModel');
const Appointment = require('../models/appointModel');

const WELCOME_COUPON_CODE = 'WELCOME10';
const REFERRAL_NEW_USER_COUPON_CODE = 'REF5';
const LEGACY_REFERRAL_NEW_USER_CODE = 'REF10';
const REFERRAL_REWARD_COUPON_CODE = 'REFER5GET10';
const WELCOME_DISCOUNT_PERCENT = 10;
const REFERRAL_NEW_USER_DISCOUNT_PERCENT = 5;
const FIFTEEN_DAYS_MS = 15 * 24 * 60 * 60 * 1000;
const THIRTY_DAYS_MS = 30 * 24 * 60 * 60 * 1000;

function calculatePercentDiscount(baseAmount, percent = WELCOME_DISCOUNT_PERCENT) {
  const base = Number(baseAmount || 0);
  const pct = Number(percent || 0);
  if (!Number.isFinite(base) || base <= 0 || !Number.isFinite(pct) || pct <= 0) {
    return { baseAmount: 0, discount: 0, finalAmount: 0 };
  }
  const discount = Math.round(base * (pct / 100) * 100) / 100;
  const finalAmount = Math.max(0, Number((base - discount).toFixed(2)));
  return { baseAmount: base, discount, finalAmount };
}

function calculate10PercentDiscount(baseAmount) {
  return calculatePercentDiscount(baseAmount, WELCOME_DISCOUNT_PERCENT);
}

function getReferralBonusWindow(user) {
  if (!user) return { activeFrom: null, expiresAt: null, isExpiredByTime: false };
  const activeFrom = new Date(user.createdAt || user.first_login_at || Date.now());
  const expiresAt = new Date(activeFrom.getTime() + FIFTEEN_DAYS_MS);
  const isExpiredByTime = Date.now() > expiresAt.getTime();
  return { activeFrom, expiresAt, isExpiredByTime };
}

function parseRequestedCouponCodes(rawCouponCode, rawCouponCodes) {
  const codes = new Set();
  if (Array.isArray(rawCouponCodes)) {
    rawCouponCodes.forEach((c) => {
      const normalized = String(c || '').trim().toUpperCase();
      if (normalized) codes.add(normalized);
    });
  }
  if (rawCouponCode) {
    String(rawCouponCode)
      .split(/[+,]/)
      .map((s) => s.trim().toUpperCase())
      .filter(Boolean)
      .forEach((c) => codes.add(c));
  }
  return Array.from(codes);
}

async function computeRefer5Milestones(userId, userDoc = null) {
  const user =
    userDoc ||
    (await User.findById(userId)
      .select('createdAt updatedAt referral_count referral_reward_coupons_available referral_reward_coupons_used')
      .lean());
  if (!user) {
    return {
      referralCount: 0,
      completedRounds: 0,
      rounds: [],
      activeRounds: [],
      nextRoundNumber: 1,
      progressInCurrentRound: 0,
      friendsNeededForNextRound: 5,
    };
  }

  const [referredUsers, rewardOrders] = await Promise.all([
    User.find({ referred_by_user_id: String(userId) })
      .sort({ createdAt: 1 })
      .select('createdAt')
      .lean(),
    Order.find({
      user_id: String(userId),
      coupon_code: { $regex: /\bREFER5GET10\b/i },
    })
      .sort({ placed_at: 1, createdAt: 1 })
      .select('placed_at createdAt')
      .lean(),
  ]);

  const referralCount = Math.max(Number(user.referral_count || 0), referredUsers.length);
  const completedRounds = Math.floor(referralCount / 5);
  const usedCount = Math.max(Number(user.referral_reward_coupons_used || 0), rewardOrders.length);
  const nowMs = Date.now();
  const rounds = [];

  for (let roundIdx = 1; roundIdx <= completedRounds; roundIdx++) {
    const milestoneUser = referredUsers[roundIdx * 5 - 1];
    const unlockedAt = milestoneUser?.createdAt
      ? new Date(milestoneUser.createdAt)
      : new Date(user.updatedAt || user.createdAt || nowMs);
    const expiresAt = new Date(unlockedAt.getTime() + FIFTEEN_DAYS_MS);
    const orderForRound = rewardOrders[roundIdx - 1] || null;
    const isUsed = Boolean(orderForRound || roundIdx <= usedCount);
    const isExpired = !isUsed && nowMs > expiresAt.getTime();
    const status = isUsed ? 'used' : isExpired ? 'expired' : 'active';

    rounds.push({
      round: roundIdx,
      status,
      activeFrom: unlockedAt,
      expiresAt,
      usedAt: orderForRound
        ? orderForRound.placed_at || orderForRound.createdAt
        : isUsed
        ? unlockedAt
        : null,
    });
  }

  const activeRounds = rounds.filter((r) => r.status === 'active');
  const progressInCurrentRound = referralCount % 5;

  return {
    referralCount,
    completedRounds,
    rounds,
    activeRounds,
    nextRoundNumber: completedRounds + 1,
    progressInCurrentRound,
    friendsNeededForNextRound: 5 - progressInCurrentRound,
  };
}

async function getUserCouponEligibility(userId) {
  if (!userId) {
    return {
      couponCode: WELCOME_COUPON_CODE,
      discountPercent: WELCOME_DISCOUNT_PERCENT,
      firstOrderEligible: false,
      firstAppointmentEligible: false,
      firstOrderUsed: false,
      firstAppointmentUsed: false,
      referralBonusEligible: false,
      referralBonusCode: REFERRAL_NEW_USER_COUPON_CODE,
      referralBonusPercent: REFERRAL_NEW_USER_DISCOUNT_PERCENT,
      referralBonusActiveFrom: null,
      referralBonusExpiresAt: null,
      referralRewardCartEligible: false,
      referralRewardsAvailable: 0,
      bestCartCouponCode: '',
      bestCartDiscountPercent: 0,
      isNewUser: false,
    };
  }

  const [user, activeOrderCount, activeApptCount] = await Promise.all([
    User.findById(userId)
      .select(
        'last_login first_login_at createdAt updatedAt first_order_coupon_used first_appointment_coupon_used referral_bonus_eligible referral_bonus_used referral_count referral_reward_coupons_available referral_reward_coupons_used'
      )
      .lean(),
    Order.countDocuments({ user_id: String(userId), status: { $ne: 'cancelled' } }),
    Appointment.countDocuments({
      user_id: String(userId),
      status: { $nin: ['cancelled', 'rejected'] },
    }),
  ]);

  if (!user) {
    return {
      couponCode: WELCOME_COUPON_CODE,
      discountPercent: WELCOME_DISCOUNT_PERCENT,
      firstOrderEligible: false,
      firstAppointmentEligible: false,
      firstOrderUsed: false,
      firstAppointmentUsed: false,
      referralBonusEligible: false,
      referralBonusCode: REFERRAL_NEW_USER_COUPON_CODE,
      referralBonusPercent: REFERRAL_NEW_USER_DISCOUNT_PERCENT,
      referralBonusActiveFrom: null,
      referralBonusExpiresAt: null,
      referralRewardCartEligible: false,
      referralRewardsAvailable: 0,
      bestCartCouponCode: '',
      bestCartDiscountPercent: 0,
      isNewUser: false,
    };
  }

  // 10% welcome coupons are lifetime until first order / appointment is placed (with or without coupon)
  const firstOrderUsed = Boolean(user.first_order_coupon_used) || activeOrderCount > 0;
  const firstAppointmentUsed = Boolean(user.first_appointment_coupon_used) || activeApptCount > 0;
  const firstOrderEligible = !firstOrderUsed;
  const firstAppointmentEligible = !firstAppointmentUsed;

  // 5% medicine-only referral coupon stays active for 15 days from account creation until redeemed once
  const { activeFrom: refActiveFrom, expiresAt: refExpiresAt, isExpiredByTime: refExpired } =
    getReferralBonusWindow(user);
  const referralBonusEligible = Boolean(
    user.referral_bonus_eligible && !user.referral_bonus_used && !refExpired
  );

  const milestoneInfo = await computeRefer5Milestones(userId, user);
  const referralRewardsAvailable = milestoneInfo.activeRounds.length;
  const referralRewardCartEligible = referralRewardsAvailable > 0;
  const activeReferRewardExpiresAt =
    milestoneInfo.activeRounds.length > 0 ? milestoneInfo.activeRounds[0].expiresAt : null;

  let bestCartCouponCode = '';
  let bestCartDiscountPercent = 0;
  if (firstOrderEligible) {
    bestCartCouponCode = WELCOME_COUPON_CODE;
    bestCartDiscountPercent = WELCOME_DISCOUNT_PERCENT;
  } else if (referralRewardCartEligible) {
    bestCartCouponCode = REFERRAL_REWARD_COUPON_CODE;
    bestCartDiscountPercent = WELCOME_DISCOUNT_PERCENT;
  } else if (referralBonusEligible) {
    bestCartCouponCode = REFERRAL_NEW_USER_COUPON_CODE;
    bestCartDiscountPercent = REFERRAL_NEW_USER_DISCOUNT_PERCENT;
  }

  return {
    couponCode: bestCartCouponCode || WELCOME_COUPON_CODE,
    discountPercent: bestCartDiscountPercent || WELCOME_DISCOUNT_PERCENT,
    firstOrderEligible,
    firstAppointmentEligible,
    firstOrderUsed,
    firstAppointmentUsed,
    referralBonusEligible,
    referralBonusCode: REFERRAL_NEW_USER_COUPON_CODE,
    referralBonusPercent: REFERRAL_NEW_USER_DISCOUNT_PERCENT,
    referralBonusActiveFrom: user.referral_bonus_eligible ? refActiveFrom : null,
    referralBonusExpiresAt: user.referral_bonus_eligible ? refExpiresAt : null,
    referralRewardCartEligible,
    referralRewardsAvailable,
    referralRewardExpiresAt: activeReferRewardExpiresAt,
    bestCartCouponCode,
    bestCartDiscountPercent,
    isNewUser: firstOrderEligible || firstAppointmentEligible || referralBonusEligible,
  };
}

/**
 * Returns complete coupon card records with active status, active date, and expire/used date.
 */
async function getUserCouponsDetails(userId) {
  const user = await User.findById(userId)
    .select(
      'createdAt updatedAt first_login_at first_order_coupon_used first_appointment_coupon_used referral_count referral_reward_coupons_available referral_reward_coupons_used referral_bonus_eligible referral_bonus_used referred_by_code'
    )
    .lean();

  if (!user) return [];

  const [
    welcomeOrder,
    refBonusOrder,
    welcomeAppt,
    firstActiveOrder,
    firstActiveAppt,
    milestoneInfo,
  ] = await Promise.all([
    Order.findOne({
      user_id: String(userId),
      coupon_code: { $regex: /\bWELCOME10\b/i },
    })
      .sort({ placed_at: -1 })
      .select('placed_at createdAt discount_amount')
      .lean(),
    Order.findOne({
      user_id: String(userId),
      coupon_code: { $regex: /\b(REF5|REF10)\b/i },
    })
      .sort({ placed_at: -1 })
      .select('placed_at createdAt discount_amount coupon_code')
      .lean(),
    Appointment.findOne({ user_id: String(userId), coupon_code: WELCOME_COUPON_CODE })
      .sort({ createdAt: -1 })
      .select('createdAt discount_amount')
      .lean(),
    Order.findOne({ user_id: String(userId), status: { $ne: 'cancelled' } })
      .sort({ placed_at: 1, createdAt: 1 })
      .select('placed_at createdAt')
      .lean(),
    Appointment.findOne({
      user_id: String(userId),
      status: { $nin: ['cancelled', 'rejected'] },
    })
      .sort({ createdAt: 1 })
      .select('createdAt')
      .lean(),
    computeRefer5Milestones(userId, user),
  ]);

  const now = new Date();
  const accountCreatedAt = new Date(user.createdAt || user.first_login_at || now);
  const { activeFrom: refActiveFrom, expiresAt: refExpiresAt, isExpiredByTime: refExpired } =
    getReferralBonusWindow(user);

  const cards = [];

  // 1. First Medicine Order Coupon (10% OFF - Lifetime until 1st order is placed)
  const firstOrderRedeemedAt = welcomeOrder ? welcomeOrder.placed_at || welcomeOrder.createdAt : null;
  const isFirstOrderUsed = Boolean(user.first_order_coupon_used || firstOrderRedeemedAt);
  const firstOrderExpiredAt =
    !isFirstOrderUsed && firstActiveOrder
      ? firstActiveOrder.placed_at || firstActiveOrder.createdAt
      : null;

  let firstOrderStatus = 'active';
  if (isFirstOrderUsed) firstOrderStatus = 'used';
  else if (firstOrderExpiredAt) firstOrderStatus = 'expired';

  cards.push({
    id: 'welcome-first-order',
    code: WELCOME_COUPON_CODE,
    title: '10% OFF on First Pharmacy Order',
    description:
      'Active for lifetime until your first order is placed. Expires if first order is placed without selecting this coupon.',
    discountPercent: 10,
    category: 'order',
    isLifetime: true,
    activeFrom: accountCreatedAt,
    expiresAt: firstOrderExpiredAt,
    usedAt: firstOrderRedeemedAt || (isFirstOrderUsed ? accountCreatedAt : null),
    status: firstOrderStatus,
    expiryReason: firstOrderExpiredAt ? 'First order was placed without selecting this coupon' : '',
    actionPath: '/cart',
    actionLabel: 'Use in Cart',
  });

  // 2. First Doctor Appointment Coupon (10% OFF - Lifetime until 1st appointment is booked)
  const firstApptRedeemedAt = welcomeAppt ? welcomeAppt.createdAt : null;
  const isFirstApptUsed = Boolean(user.first_appointment_coupon_used || firstApptRedeemedAt);
  const firstApptExpiredAt = !isFirstApptUsed && firstActiveAppt ? firstActiveAppt.createdAt : null;

  let firstApptStatus = 'active';
  if (isFirstApptUsed) firstApptStatus = 'used';
  else if (firstApptExpiredAt) firstApptStatus = 'expired';

  cards.push({
    id: 'welcome-first-appointment',
    code: WELCOME_COUPON_CODE,
    title: '10% OFF on First Doctor Appointment',
    description:
      'Active for lifetime until your first appointment is booked. Expires if booked without selecting this coupon.',
    discountPercent: 10,
    category: 'appointment',
    isLifetime: true,
    activeFrom: accountCreatedAt,
    expiresAt: firstApptExpiredAt,
    usedAt: firstApptRedeemedAt || (isFirstApptUsed ? accountCreatedAt : null),
    status: firstApptStatus,
    expiryReason: firstApptExpiredAt ? 'First appointment was booked without selecting this coupon' : '',
    actionPath: '/doctors',
    actionLabel: 'Book Doctor',
  });

  // 3. New User Referral Medicine Bonus Coupon (5% OFF ONLY on cart medicines, expires 15 days from account creation)
  if (user.referral_bonus_eligible || user.referral_bonus_used || refBonusOrder) {
    const refUsedAt = refBonusOrder ? refBonusOrder.placed_at || refBonusOrder.createdAt : null;
    const isRefUsed = Boolean(user.referral_bonus_used || refUsedAt);
    let refStatus = 'active';
    if (isRefUsed) refStatus = 'used';
    else if (refExpired) refStatus = 'expired';

    cards.push({
      id: 'referral-signup-bonus',
      code:
        refBonusOrder?.coupon_code?.match(/\b(REF5|REF10)\b/i)?.[0]?.toUpperCase() ||
        REFERRAL_NEW_USER_COUPON_CODE,
      title: '5% OFF on Cart Medicines (Referral Bonus)',
      description: user.referred_by_code
        ? `Valid only on cart medicine orders for 15 days from account creation (Code: ${user.referred_by_code}). Can be combined with 10% welcome coupon.`
        : 'One-time 5% discount valid only on cart medicine orders for 15 days from account creation.',
      discountPercent: REFERRAL_NEW_USER_DISCOUNT_PERCENT,
      category: 'order',
      isLifetime: false,
      activeFrom: refActiveFrom,
      expiresAt: refExpiresAt,
      usedAt: refUsedAt || (isRefUsed ? refActiveFrom : null),
      status: refStatus,
      expiryReason: refStatus === 'expired' ? '15-day referral coupon validity ended' : '',
      actionPath: '/cart',
      actionLabel: 'Apply in Cart',
    });
  }

  // 4. Referrer 5-Friend Milestone Cart Reward Rounds (unlocked when 5 new accounts are created, valid 15 days from unlock)
  for (const r of [...milestoneInfo.rounds].reverse()) {
    cards.push({
      id: `refer-5-cart-reward-r${r.round}`,
      code: REFERRAL_REWARD_COUPON_CODE,
      title:
        milestoneInfo.completedRounds > 1
          ? `Refer 5 Friends — 10% OFF Cart (Round ${r.round})`
          : 'Refer 5 Friends — 10% OFF Cart Products',
      description:
        r.status === 'active'
          ? 'Unlocked on reaching 5 friend sign-ups! Valid for 15 days on cart orders.'
          : r.status === 'used'
          ? `Round ${r.round} 10% cart reward redeemed.`
          : `Round ${r.round} expired 15 days after unlock.`,
      discountPercent: 10,
      category: 'referral',
      isLifetime: false,
      activeFrom: r.activeFrom,
      expiresAt: r.expiresAt,
      usedAt: r.usedAt,
      status: r.status,
      expiryReason: r.status === 'expired' ? '15 days passed after unlock date' : '',
      actionPath: '/cart',
      actionLabel: 'Apply in Cart',
    });
  }

  // Next Locked Round (no expiry date until 5 new accounts join)
  cards.push({
    id: `refer-5-cart-reward-next-r${milestoneInfo.nextRoundNumber}`,
    code: REFERRAL_REWARD_COUPON_CODE,
    title:
      milestoneInfo.nextRoundNumber > 1
        ? `Refer 5 Friends — Next 10% OFF Cart (Round ${milestoneInfo.nextRoundNumber})`
        : 'Refer 5 Friends — 10% OFF Cart Products',
    description: `Invite ${milestoneInfo.friendsNeededForNextRound} more friend(s) (${milestoneInfo.progressInCurrentRound}/5 in Round ${milestoneInfo.nextRoundNumber}) to unlock 10% OFF cart discount.`,
    discountPercent: 10,
    category: 'referral',
    isLifetime: false,
    isMilestoneLocked: true,
    activeFrom: null,
    expiresAt: null,
    usedAt: null,
    status: 'locked',
    progressCount: milestoneInfo.progressInCurrentRound,
    targetCount: 5,
    actionPath: '/refer',
    actionLabel: 'Refer Friends',
  });

  return cards;
}

async function resolveOrderCoupon(userId, itemsSubtotal, applyCouponFlag, rawCouponCode, rawCouponCodes = []) {
  const requestedCodes = parseRequestedCouponCodes(rawCouponCode, rawCouponCodes);
  const wantsCoupon = applyCouponFlag === true || requestedCodes.length > 0;

  if (!wantsCoupon) {
    return { applied: false, couponCode: '', couponCodes: [], discountAmount: 0, discountPercent: 0 };
  }

  const eligibility = await getUserCouponEligibility(userId);
  const appliedItems = [];

  if (requestedCodes.length > 0) {
    for (const code of requestedCodes) {
      if (code === WELCOME_COUPON_CODE) {
        if (!eligibility.firstOrderEligible) {
          throw new Error('10% welcome coupon is valid only on your first order');
        }
        appliedItems.push({ code: WELCOME_COUPON_CODE, percent: WELCOME_DISCOUNT_PERCENT });
      } else if (code === REFERRAL_NEW_USER_COUPON_CODE || code === LEGACY_REFERRAL_NEW_USER_CODE) {
        if (!eligibility.referralBonusEligible) {
          throw new Error('5% referral medicine coupon is expired (15 days) or already used');
        }
        appliedItems.push({ code: REFERRAL_NEW_USER_COUPON_CODE, percent: REFERRAL_NEW_USER_DISCOUNT_PERCENT });
      } else if (code === REFERRAL_REWARD_COUPON_CODE) {
        if (!eligibility.referralRewardCartEligible) {
          throw new Error('Refer 5 friends to unlock this 10% cart reward coupon');
        }
        appliedItems.push({ code: REFERRAL_REWARD_COUPON_CODE, percent: WELCOME_DISCOUNT_PERCENT });
      } else {
        throw new Error(`Invalid coupon code: ${code}`);
      }
    }
  } else if (eligibility.bestCartCouponCode) {
    appliedItems.push({
      code: eligibility.bestCartCouponCode,
      percent: eligibility.bestCartDiscountPercent || WELCOME_DISCOUNT_PERCENT,
    });
  } else {
    throw new Error('No active order coupon is eligible for this account');
  }

  const totalPercent = appliedItems.reduce((sum, item) => sum + item.percent, 0);
  const rawDiscount = appliedItems.reduce(
    (sum, item) => sum + calculatePercentDiscount(itemsSubtotal, item.percent).discount,
    0
  );
  const discountAmount = Math.min(Number(itemsSubtotal || 0), Math.round(rawDiscount * 100) / 100);
  const couponCodes = appliedItems.map((i) => i.code);

  return {
    applied: true,
    couponCode: couponCodes.join(' + '),
    couponCodes,
    discountAmount,
    discountPercent: totalPercent,
  };
}

async function consumeOrderCoupon(userId, couponCodeOrCodes) {
  if (!userId || !couponCodeOrCodes) return;
  const codes = Array.isArray(couponCodeOrCodes)
    ? couponCodeOrCodes.map((c) => String(c || '').trim().toUpperCase())
    : parseRequestedCouponCodes(couponCodeOrCodes);

  for (const code of codes) {
    if (code === WELCOME_COUPON_CODE) {
      await User.findByIdAndUpdate(userId, { $set: { first_order_coupon_used: true } });
    } else if (code === REFERRAL_NEW_USER_COUPON_CODE || code === LEGACY_REFERRAL_NEW_USER_CODE) {
      await User.findByIdAndUpdate(userId, { $set: { referral_bonus_used: true } });
    } else if (code === REFERRAL_REWARD_COUPON_CODE) {
      const decremented = await User.findOneAndUpdate(
        { _id: userId, referral_reward_coupons_available: { $gt: 0 } },
        { $inc: { referral_reward_coupons_available: -1, referral_reward_coupons_used: 1 } }
      );
      if (!decremented) {
        await User.findByIdAndUpdate(userId, { $inc: { referral_reward_coupons_used: 1 } });
      }
    }
  }
}

module.exports = {
  WELCOME_COUPON_CODE,
  REFERRAL_NEW_USER_COUPON_CODE,
  REFERRAL_REWARD_COUPON_CODE,
  WELCOME_DISCOUNT_PERCENT,
  REFERRAL_NEW_USER_DISCOUNT_PERCENT,
  FIFTEEN_DAYS_MS,
  calculatePercentDiscount,
  calculate10PercentDiscount,
  computeRefer5Milestones,
  getUserCouponEligibility,
  getUserCouponsDetails,
  resolveOrderCoupon,
  consumeOrderCoupon,
};
