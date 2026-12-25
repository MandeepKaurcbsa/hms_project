const mongoose = require('mongoose');

const deliveryBoySchema = new mongoose.Schema({
    first_name: { type: String, required: true, trim: true },
    last_name: { type: String, required: true, trim: true },
    email: { type: String, required: true, unique: true, lowercase: true, trim: true },
    password: { type: String, required: true },
    phone: { type: String, required: true, trim: true },
    address: { type: String, default: '', trim: true },
    dob: { type: Date, default: null },
    is_18_plus: { type: Boolean, default: true },
    aadhar_number: { type: String, default: '', trim: true },
    aadhar_card_img: { type: String, default: '' },
    aadhar_verified: { type: Boolean, default: false },
    education: { type: String, default: '12th Pass', trim: true },
    has_vehicle: { type: Boolean, default: true },
    vehicle_number: { type: String, default: '', trim: true },
    driving_license_number: { type: String, default: '', trim: true },
    driving_license_img: { type: String, default: '' },
    dp_activated: { type: Boolean, default: false },
    status: { type: String, enum: ['available', 'busy', 'offline'], default: 'offline' },
    approval_status: {
        type: String,
        enum: ['pending', 'approved', 'rejected'],
        default: 'pending'
    },
    rejection_reason: { type: String, default: '' },
    approved_at: { type: Date, default: null },
    profile_img: { type: String, default: '' }
}, { timestamps: true });

module.exports = mongoose.model('DeliveryBoy', deliveryBoySchema);
