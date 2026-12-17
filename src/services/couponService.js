const User = require('../models/userModel');
const Order = require('../models/orderModel');
const Appointment = require('../models/appointModel');

const WELCOME_COUPON_CODE = 'WELCOME10';
const WELCOME_DISCOUNT_PERCENT = 10;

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
      isNewUser: false,
    };
  }

  const [user, activeOrderCount, activeApptCount] = await Promise.all([
    User.findById(userId)
      .select('last_login first_login_at first_order_coupon_used first_appointment_coupon_used')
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
      isNewUser: false,
    };
  }

  const firstOrderUsed = Boolean(user.first_order_coupon_used) || activeOrderCount > 0;
  const firstAppointmentUsed = Boolean(user.first_appointment_coupon_used) || activeApptCount > 0;
  const firstOrderEligible = !firstOrderUsed;
  const firstAppointmentEligible = !firstAppointmentUsed;

  return {
    couponCode: WELCOME_COUPON_CODE,
    discountPercent: WELCOME_DISCOUNT_PERCENT,
    firstOrderEligible,
    firstAppointmentEligible,
    firstOrderUsed,
    firstAppointmentUsed,
    isNewUser: firstOrderEligible || firstAppointmentEligible,
  };
}

module.exports = {
  WELCOME_COUPON_CODE,
  WELCOME_DISCOUNT_PERCENT,
  calculate10PercentDiscount,
  getUserCouponEligibility,
};
