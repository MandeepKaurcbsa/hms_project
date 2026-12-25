const Order = require('../models/orderModel');
const Review = require('../models/reviewModel');
const { findOrderItemIndex, enrichOrdersForUser } = require('../services/orderEnrichmentService');

const DELIVERY_EXPERIENCE_LABELS = {
  1: 'Very Bad',
  2: 'Bad',
  3: 'Good',
  4: 'Great',
  5: 'Excellent',
};

/**
 * Submit or update product rating, written review, and/or delivery experience rating
 * for a delivered order item, syncing both Order item and Review collection in real time.
 */
exports.submitOrderReview = async (req, res) => {
  try {
    const { id } = req.params;
    const { medicine_id, item_index, rating, review_comment, delivery_rating } = req.body;

    const hasProductRating = rating !== undefined && rating !== null && rating !== '';
    const hasReviewComment = typeof review_comment === 'string';
    const trimmedComment = hasReviewComment ? review_comment.trim() : undefined;
    const hasNonEmptyComment = Boolean(trimmedComment);
    const hasDeliveryRating = delivery_rating !== undefined && delivery_rating !== null && delivery_rating !== '';

    if (!hasProductRating && !hasNonEmptyComment && !hasDeliveryRating) {
      return res.status(400).json({
        success: false,
        message: 'Please provide a star rating, written review, or delivery experience rating',
      });
    }

    let parsedRating = null;
    if (hasProductRating) {
      parsedRating = Number(rating);
      if (!Number.isFinite(parsedRating) || parsedRating < 1 || parsedRating > 5) {
        return res.status(400).json({
          success: false,
          message: 'Product rating must be between 1 and 5 stars',
        });
      }
      parsedRating = Math.round(parsedRating);
    }

    let parsedDeliveryRating = null;
    if (hasDeliveryRating) {
      parsedDeliveryRating = Number(delivery_rating);
      if (!Number.isFinite(parsedDeliveryRating) || parsedDeliveryRating < 1 || parsedDeliveryRating > 5) {
        return res.status(400).json({
          success: false,
          message: 'Delivery rating must be between 1 and 5',
        });
      }
      parsedDeliveryRating = Math.round(parsedDeliveryRating);
    }

    const order = await Order.findById(id);
    if (!order) {
      return res.status(404).json({ success: false, message: 'Order not found' });
    }

    if (order.user_id !== req.user.id) {
      return res.status(403).json({ success: false, message: 'Unauthorized to review this order' });
    }

    if (order.status === 'cancelled') {
      return res.status(400).json({
        success: false,
        message: 'Cancelled orders cannot be rated or reviewed',
      });
    }

    if (order.status !== 'delivered') {
      return res.status(400).json({
        success: false,
        message: 'Ratings and reviews are available only after the product is delivered',
      });
    }

    const numericIndex = Number.isInteger(item_index) ? item_index : Number(item_index);
    const idx = findOrderItemIndex(order, medicine_id, Number.isInteger(numericIndex) ? numericIndex : undefined);
    if (idx === -1) {
      return res.status(404).json({ success: false, message: 'Order item not found' });
    }

    const targetItem = order.items[idx];
    const now = new Date();

    if (parsedRating !== null) {
      targetItem.rating = parsedRating;
      targetItem.reviewed_at = now;
    }

    if (hasReviewComment) {
      targetItem.review_comment = trimmedComment;
      targetItem.reviewed_at = now;
    }

    if (parsedDeliveryRating !== null) {
      targetItem.delivery_rating = parsedDeliveryRating;
      targetItem.delivery_experience = DELIVERY_EXPERIENCE_LABELS[parsedDeliveryRating] || '';
      targetItem.delivery_rated_at = now;
    }

    order.markModified('items');
    await order.save();

    const reviewUpdate = {
      order_id: String(order._id),
      user_id: String(req.user.id),
      medicine_id: String(targetItem.medicine_id),
      item_index: idx,
      medicine_name: targetItem.medicine_name || '',
      rating: targetItem.rating ?? null,
      review_comment: targetItem.review_comment || '',
      delivery_rating: targetItem.delivery_rating ?? null,
      delivery_experience: targetItem.delivery_experience || '',
      reviewed_at: targetItem.reviewed_at || null,
      delivery_rated_at: targetItem.delivery_rated_at || null,
    };

    const savedReview = await Review.findOneAndUpdate(
      {
        order_id: String(order._id),
        medicine_id: String(targetItem.medicine_id),
        item_index: idx,
      },
      { $set: reviewUpdate },
      { upsert: true, returnDocument: 'after', setDefaultsOnInsert: true }
    );

    const [enrichedOrder] = await enrichOrdersForUser([order], req.user.id);

    res.status(200).json({
      success: true,
      message: 'Review saved successfully',
      order: enrichedOrder || order,
      review: savedReview,
    });
  } catch (error) {
    console.error('Error submitting review:', error);
    res.status(500).json({ success: false, message: 'Server error', error: error.message });
  }
};

exports.getMyReviews = async (req, res) => {
  try {
    const reviews = await Review.find({ user_id: String(req.user.id) }).sort({ updatedAt: -1 });
    res.status(200).json({ success: true, reviews });
  } catch (error) {
    console.error('Error fetching user reviews:', error);
    res.status(500).json({ success: false, message: 'Server error', error: error.message });
  }
};

exports.getMedicineReviews = async (req, res) => {
  try {
    const { medicineId } = req.params;
    const reviews = await Review.find({
      medicine_id: String(medicineId),
      $or: [{ rating: { $ne: null } }, { review_comment: { $ne: '' } }],
    })
      .populate('user_id', 'first_name last_name')
      .sort({ updatedAt: -1 });

    const rated = reviews.filter((r) => typeof r.rating === 'number');
    const averageRating =
      rated.length > 0
        ? Number((rated.reduce((sum, r) => sum + r.rating, 0) / rated.length).toFixed(1))
        : 0;

    res.status(200).json({
      success: true,
      averageRating,
      totalReviews: reviews.length,
      reviews,
    });
  } catch (error) {
    console.error('Error fetching medicine reviews:', error);
    res.status(500).json({ success: false, message: 'Server error', error: error.message });
  }
};
