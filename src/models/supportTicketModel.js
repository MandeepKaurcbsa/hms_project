const mongoose = require('mongoose');

const supportTicketSchema = new mongoose.Schema(
  {
    user_id: {
      type: String,
      required: true,
      ref: 'User',
      index: true,
    },
    order_id: {
      type: String,
      default: null,
    },
    medicine_id: {
      type: String,
      default: null,
    },
    medicine_name: {
      type: String,
      default: '',
      trim: true,
    },
    query_type: {
      type: String,
      enum: ['order', 'non_order'],
      default: 'order',
    },
    category: {
      type: String,
      required: true,
      trim: true,
    },
    subject: {
      type: String,
      default: '',
      trim: true,
    },
    message: {
      type: String,
      required: true,
      trim: true,
    },
    status: {
      type: String,
      enum: ['open', 'in_progress', 'resolved'],
      default: 'open',
    },
  },
  { timestamps: true }
);

module.exports = mongoose.model('SupportTicket', supportTicketSchema);
