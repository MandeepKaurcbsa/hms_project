const User = require('../models/userModel');
const Doctor = require('../models/doctorModel');
const Medicine = require('../models/medicineModel');
const Review = require('../models/reviewModel');

function findOrderItemIndex(order, medicine_id, item_index) {
  if (typeof item_index === 'number' && Number.isInteger(item_index) && order.items[item_index]) {
    if (!medicine_id || order.items[item_index].medicine_id === medicine_id) {
      return item_index;
    }
  }
  return order.items.findIndex((item) => item.medicine_id === medicine_id);
}

async function enrichOrdersForUser(ordersList, userId) {
  if (!Array.isArray(ordersList) || ordersList.length === 0) return [];

  let user = await User.findById(userId).select('first_name last_name email phone').lean();
  if (!user) {
    user = await Doctor.findById(userId).select('first_name last_name email phone').lean();
  }
  const baseCustomerDetails = user
    ? {
        name: `${user.first_name || ''} ${user.last_name || ''}`.trim() || 'Customer',
        phone: user.phone || '',
        email: user.email || '',
      }
    : { name: 'Customer', phone: '', email: '' };

  const orderIds = [];
  const medicineIds = new Set();
  ordersList.forEach((o) => {
    if (o._id) orderIds.push(String(o._id));
    (o.items || []).forEach((it) => {
      if (it.medicine_id) medicineIds.add(it.medicine_id);
    });
  });

  const [medicines, reviews] = await Promise.all([
    medicineIds.size > 0
      ? Medicine.find({ _id: { $in: Array.from(medicineIds) } })
          .select('_id expiry_date strength unit category manufacturer generic_name medicine_image')
          .lean()
      : [],
    orderIds.length > 0
      ? Review.find({ order_id: { $in: orderIds } }).lean()
      : [],
  ]);

  const medMap = new Map(medicines.map((m) => [String(m._id), m]));
  const reviewMap = new Map();
  reviews.forEach((r) => {
    reviewMap.set(`${r.order_id}:${r.medicine_id}:${r.item_index ?? 0}`, r);
  });

  return ordersList.map((orderDoc) => {
    const orderObj = typeof orderDoc.toObject === 'function' ? orderDoc.toObject() : { ...orderDoc };
    const addr = orderObj.delivery_address || {};
    orderObj.customer_details = {
      name:
        baseCustomerDetails.name && baseCustomerDetails.name !== 'Customer'
          ? baseCustomerDetails.name
          : addr.recipient_name || 'Customer',
      phone: baseCustomerDetails.phone || addr.phone || '',
      email: baseCustomerDetails.email || '',
    };

    orderObj.items = (orderObj.items || []).map((it, idx) => {
      const med = medMap.get(String(it.medicine_id));
      const rev =
        reviewMap.get(`${orderObj._id}:${it.medicine_id}:${idx}`) ||
        reviewMap.get(`${orderObj._id}:${it.medicine_id}:0`);

      return {
        ...it,
        expiry_date: it.expiry_date || (med ? med.expiry_date : null),
        strength: it.strength || (med ? med.strength : ''),
        unit: it.unit || (med ? med.unit : ''),
        category: it.category || (med ? med.category : ''),
        manufacturer: it.manufacturer || (med ? med.manufacturer : ''),
        generic_name: it.generic_name || (med ? med.generic_name : ''),
        medicine_image: it.medicine_image || (med ? med.medicine_image : ''),
        rating: it.rating ?? (rev ? rev.rating : null),
        review_comment: it.review_comment || (rev ? rev.review_comment : ''),
        reviewed_at: it.reviewed_at || (rev ? rev.reviewed_at : null),
        delivery_rating: it.delivery_rating ?? (rev ? rev.delivery_rating : null),
        delivery_experience: it.delivery_experience || (rev ? rev.delivery_experience : ''),
        delivery_rated_at: it.delivery_rated_at || (rev ? rev.delivery_rated_at : null),
      };
    });
    return orderObj;
  });
}

module.exports = {
  findOrderItemIndex,
  enrichOrdersForUser,
};
