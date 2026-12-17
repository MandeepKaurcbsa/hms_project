const mongoose = require('mongoose');

const reviewSchema = new mongoose.Schema(
  {
    order_id: {
      type: String,
      required: true,
      ref: 'Order',
      index: true,
    },
    user_id: {
      type: String,
      required: true,
      ref: 'User',
      index: true,
    },
    medicine_id: {
      type: String,
      required: true,
      ref: 'Medicine',
      index: true,
    },
    item_index: {
      type: Number,
      default: 0,
    },
    medicine_name: {
      type: String,
      default: '',
      trim: true,
    },
    rating: {
      type: Number,
      min: 1,
      max: 5,
      default: null,
    },
    review_comment: {
      type: String,
      default: '',
      trim: true,
    },
    delivery_rating: {
      type: Number,
      min: 1,
      max: 5,
      default: null,
    },
    delivery_experience: {
      type: String,
      enum: ['', 'Very Bad', 'Bad', 'Good', 'Great', 'Excellent'],
      default: '',
    },
    reviewed_at: {
      type: Date,
      default: null,
    },
    delivery_rated_at: {
      type: Date,
      default: null,
    },
  },
  { timestamps: true }
);

reviewSchema.index({ order_id: 1, medicine_id: 1, item_index: 1 }, { unique: true });

module.exports = mongoose.model('Review', reviewSchema);
