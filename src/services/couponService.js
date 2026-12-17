const User = require('../models/userModel');
const Order = require('../models/orderModel');
const Appointment = require('../models/appointModel');

const WELCOME_COUPON_CODE = 'WELCOME10';
const REFERRAL_NEW_USER_COUPON_CODE = 'REF10';
const REFERRAL_REWARD_COUPON_CODE = 'REFER5GET10';
const WELCOME_DISCOUNT_PERCENT = 10;
const THIRTY_DAYS_MS = 30 * 24 * 60 * 60 * 1000;

function calculate10PercentDiscount(baseAmount) {
  const base = Number(baseAmount || 0);
  if (!Number.isFinite(base) || base <= 0) {
    return { baseAmount: 0, discount: 0, finalAmount: 0 };
  }
  const discount = Math.round(base * (WELCOME_DISCOUNT_PERCENT / 100) * 100) / 100;
  const finalAmount = Math.max(0, Number((base - discount).toFixed(2)));
  return { baseAmount: base, discount, finalAmount };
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
      referralRewardCartEligible: false,
      referralRewardsAvailable: 0,
      bestCartCouponCode: '',
      isNewUser: false,
    };
  }

  const [user, activeOrderCount, activeApptCount] = await Promise.all([
    User.findById(userId)
      .select(
        'last_login first_login_at createdAt first_order_coupon_used first_appointment_coupon_used referral_bonus_eligible referral_bonus_used referral_reward_coupons_available referral_reward_coupons_used'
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
      referralRewardCartEligible: false,
      referralRewardsAvailable: 0,
      bestCartCouponCode: '',
      isNewUser: false,
    };
  }

  const firstOrderUsed = Boolean(user.first_order_coupon_used) || activeOrderCount > 0;
  const firstAppointmentUsed = Boolean(user.first_appointment_coupon_used) || activeApptCount > 0;
  const firstOrderEligible = !firstOrderUsed;
  const firstAppointmentEligible = !firstAppointmentUsed;
  const referralBonusEligible = Boolean(user.referral_bonus_eligible && !user.referral_bonus_used);
  const referralRewardsAvailable = Number(user.referral_reward_coupons_available || 0);
  const referralRewardCartEligible = referralRewardsAvailable > 0;

  let bestCartCouponCode = '';
  if (firstOrderEligible) bestCartCouponCode = WELCOME_COUPON_CODE;
  else if (referralBonusEligible) bestCartCouponCode = REFERRAL_NEW_USER_COUPON_CODE;
  else if (referralRewardCartEligible) bestCartCouponCode = REFERRAL_REWARD_COUPON_CODE;

  return {
    couponCode: bestCartCouponCode || WELCOME_COUPON_CODE,
    discountPercent: WELCOME_DISCOUNT_PERCENT,
    firstOrderEligible,
    firstAppointmentEligible,
    firstOrderUsed,
    firstAppointmentUsed,
    referralBonusEligible,
    referralRewardCartEligible,
    referralRewardsAvailable,
    bestCartCouponCode,
    isNewUser: firstOrderEligible || firstAppointmentEligible || referralBonusEligible,
  };
}

/**
 * Returns complete coupon card records with active period, used date, or expiry date.
 */
async function getUserCouponsDetails(userId) {
  const user = await User.findById(userId)
    .select(
      'createdAt first_login_at first_order_coupon_used first_appointment_coupon_used referral_count referral_reward_coupons_available referral_reward_coupons_used referral_bonus_eligible referral_bonus_used referred_by_code'
    )
    .lean();

  if (!user) return [];

  const [welcomeOrder, refBonusOrder, refRewardOrder, welcomeAppt, activeOrderCount, activeApptCount] =
    await Promise.all([
      Order.findOne({ user_id: String(userId), coupon_code: WELCOME_COUPON_CODE })
        .sort({ placed_at: -1 })
        .select('placed_at createdAt discount_amount')
        .lean(),
      Order.findOne({ user_id: String(userId), coupon_code: REFERRAL_NEW_USER_COUPON_CODE })
        .sort({ placed_at: -1 })
        .select('placed_at createdAt discount_amount')
        .lean(),
      Order.findOne({ user_id: String(userId), coupon_code: REFERRAL_REWARD_COUPON_CODE })
        .sort({ placed_at: -1 })
        .select('placed_at createdAt discount_amount')
        .lean(),
      Appointment.findOne({ user_id: String(userId), coupon_code: WELCOME_COUPON_CODE })
        .sort({ createdAt: -1 })
        .select('createdAt discount_amount')
        .lean(),
      Order.countDocuments({ user_id: String(userId), status: { $ne: 'cancelled' } }),
      Appointment.countDocuments({
        user_id: String(userId),
        status: { $nin: ['cancelled', 'rejected'] },
      }),
    ]);

  const now = new Date();
  const baseStart = new Date(user.first_login_at || user.createdAt || now);
  const baseExpiry = new Date(baseStart.getTime() + THIRTY_DAYS_MS);

  const cards = [];

  // 1. First Medicine Order Coupon
  const firstOrderRedeemedAt = welcomeOrder ? welcomeOrder.placed_at || welcomeOrder.createdAt : null;
  const isFirstOrderUsed = Boolean(user.first_order_coupon_used || firstOrderRedeemedAt);
  let firstOrderStatus = 'active';
  if (isFirstOrderUsed) firstOrderStatus = 'used';
  else if (activeOrderCount > 0 || now > baseExpiry) firstOrderStatus = 'expired';

  cards.push({
    id: 'welcome-first-order',
    code: WELCOME_COUPON_CODE,
    title: '10% OFF on First Pharmacy Order',
    description: 'Applicable on your very first medicine order at checkout.',
    discountPercent: 10,
    category: 'order',
    activeFrom: baseStart,
    expiresAt: baseExpiry,
    usedAt: firstOrderRedeemedAt || (isFirstOrderUsed ? baseStart : null),
    status: firstOrderStatus,
    actionPath: '/pharmacy',
    actionLabel: 'Shop Pharmacy',
  });

  // 2. First Doctor Appointment Coupon
  const firstApptRedeemedAt = welcomeAppt ? welcomeAppt.createdAt : null;
  const isFirstApptUsed = Boolean(user.first_appointment_coupon_used || firstApptRedeemedAt);
  let firstApptStatus = 'active';
  if (isFirstApptUsed) firstApptStatus = 'used';
  else if (activeApptCount > 0 || now > baseExpiry) firstApptStatus = 'expired';

  cards.push({
    id: 'welcome-first-appointment',
    code: WELCOME_COUPON_CODE,
    title: '10% OFF on First Doctor Appointment',
    description: 'Valid on your first online or in-person doctor consultation.',
    discountPercent: 10,
    category: 'appointment',
    activeFrom: baseStart,
    expiresAt: baseExpiry,
    usedAt: firstApptRedeemedAt || (isFirstApptUsed ? baseStart : null),
    status: firstApptStatus,
    actionPath: '/doctors',
    actionLabel: 'Book Doctor',
  });

  // 3. New User Referral Sign-up Bonus Coupon (when user signed up / logged in with referral code)
  if (user.referral_bonus_eligible || user.referral_bonus_used || refBonusOrder) {
    const refUsedAt = refBonusOrder ? refBonusOrder.placed_at || refBonusOrder.createdAt : null;
    const isRefUsed = Boolean(user.referral_bonus_used || refUsedAt);
    let refStatus = 'active';
    if (isRefUsed) refStatus = 'used';
    else if (now > baseExpiry) refStatus = 'expired';

    cards.push({
      id: 'referral-signup-bonus',
      code: REFERRAL_NEW_USER_COUPON_CODE,
      title: 'Extra 10% OFF Referral Welcome Bonus',
      description: user.referred_by_code
        ? `Unlocked via referral code ${user.referred_by_code} for your pharmacy cart.`
        : 'Extra 10% referral bonus on your pharmacy cart.',
      discountPercent: 10,
      category: 'order',
      activeFrom: baseStart,
      expiresAt: baseExpiry,
      usedAt: refUsedAt || (isRefUsed ? baseStart : null),
      status: refStatus,
      actionPath: '/cart',
      actionLabel: 'Apply in Cart',
    });
  }

  // 4. Referrer 5-Friend Milestone Cart Reward Coupon
  const rewardsAvail = Number(user.referral_reward_coupons_available || 0);
  const rewardsUsed = Number(user.referral_reward_coupons_used || 0);
  const refCount = Number(user.referral_count || 0);
  let rewardStatus = 'locked';
  if (rewardsAvail > 0) {
    rewardStatus = now > baseExpiry && refCount === 0 ? 'expired' : 'active';
  } else if (rewardsUsed > 0 || refRewardOrder) {
    rewardStatus = 'used';
  }

  const rewardValidUntil = new Date(Date.now() + THIRTY_DAYS_MS);
  cards.push({
    id: 'refer-5-cart-reward',
    code: REFERRAL_REWARD_COUPON_CODE,
    title: 'Refer 5 Friends — 10% OFF Cart Products',
    description:
      rewardsAvail > 0
        ? `You have ${rewardsAvail} unlocked 10% cart reward coupon${rewardsAvail > 1 ? 's' : ''}!`
        : `Invite ${Math.max(1, 5 - (refCount % 5 || 0))} more friend(s) (${refCount}/5 joined) to unlock 10% OFF on cart products.`,
    discountPercent: 10,
    category: 'referral',
    activeFrom: baseStart,
    expiresAt: rewardsAvail > 0 ? rewardValidUntil : baseExpiry,
    usedAt: refRewardOrder ? refRewardOrder.placed_at || refRewardOrder.createdAt : null,
    status: rewardStatus,
    progressCount: refCount,
    targetCount: 5,
    actionPath: rewardsAvail > 0 ? '/cart' : '/refer',
    actionLabel: rewardsAvail > 0 ? 'Apply in Cart' : 'Refer Friends',
  });

  return cards;
}

async function resolveOrderCoupon(userId, itemsSubtotal, applyCouponFlag, rawCouponCode) {
  const normalizedCode = String(rawCouponCode || '').trim().toUpperCase();
  const wantsCoupon =
    applyCouponFlag === true ||
    normalizedCode === WELCOME_COUPON_CODE ||
    normalizedCode === REFERRAL_NEW_USER_COUPON_CODE ||
    normalizedCode === REFERRAL_REWARD_COUPON_CODE;

  if (!wantsCoupon) {
    return { applied: false, couponCode: '', discountAmount: 0 };
  }

  const eligibility = await getUserCouponEligibility(userId);
  let chosenCode = '';

  if (normalizedCode === WELCOME_COUPON_CODE) {
    if (!eligibility.firstOrderEligible) {
      throw new Error('10% welcome coupon is valid only on your first order');
    }
    chosenCode = WELCOME_COUPON_CODE;
  } else if (normalizedCode === REFERRAL_NEW_USER_COUPON_CODE) {
    if (!eligibility.referralBonusEligible) {
      throw new Error('Referral welcome bonus coupon is not available or already used');
    }
    chosenCode = REFERRAL_NEW_USER_COUPON_CODE;
  } else if (normalizedCode === REFERRAL_REWARD_COUPON_CODE) {
    if (!eligibility.referralRewardCartEligible) {
      throw new Error('Refer 5 friends to unlock this 10% cart reward coupon');
    }
    chosenCode = REFERRAL_REWARD_COUPON_CODE;
  } else if (eligibility.bestCartCouponCode) {
    chosenCode = eligibility.bestCartCouponCode;
  } else {
    throw new Error('No active 10% order coupon is eligible for this account');
  }

  const { discount } = calculate10PercentDiscount(itemsSubtotal);
  return { applied: true, couponCode: chosenCode, discountAmount: discount };
}

async function consumeOrderCoupon(userId, couponCode) {
  if (!userId || !couponCode) return;
  if (couponCode === WELCOME_COUPON_CODE) {
    await User.findByIdAndUpdate(userId, { $set: { first_order_coupon_used: true } });
  } else if (couponCode === REFERRAL_NEW_USER_COUPON_CODE) {
    await User.findByIdAndUpdate(userId, { $set: { referral_bonus_used: true } });
  } else if (couponCode === REFERRAL_REWARD_COUPON_CODE) {
    await User.findOneAndUpdate(
      { _id: userId, referral_reward_coupons_available: { $gt: 0 } },
      { $inc: { referral_reward_coupons_available: -1, referral_reward_coupons_used: 1 } }
    );
  }
}

module.exports = {
  WELCOME_COUPON_CODE,
  REFERRAL_NEW_USER_COUPON_CODE,
  REFERRAL_REWARD_COUPON_CODE,
  WELCOME_DISCOUNT_PERCENT,
  calculate10PercentDiscount,
  getUserCouponEligibility,
  getUserCouponsDetails,
  resolveOrderCoupon,
  consumeOrderCoupon,
};
