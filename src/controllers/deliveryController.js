const DeliveryBoy = require('../models/deliveryBoyModel');
const Order = require('../models/orderModel');
const User = require('../models/userModel');
const bcrypt = require('bcryptjs');
const jwt = require('jsonwebtoken');
const cloudinary = require('../config/cloudinary');
const {
    sendDeliveryOtpEmail,
    sendDeliveryPartnerApprovedEmail,
    sendDeliveryPartnerRejectedEmail
} = require('../services/emailService');

const ELIGIBLE_EDUCATIONS = ['12th Pass', 'Diploma / ITI', 'Graduate', 'Post Graduate'];

function calculateAgeFromDob(dobValue) {
    if (!dobValue) return -1;
    const birthDate = new Date(dobValue);
    if (Number.isNaN(birthDate.getTime())) return -1;
    const today = new Date();
    let age = today.getFullYear() - birthDate.getFullYear();
    const m = today.getMonth() - birthDate.getMonth();
    if (m < 0 || (m === 0 && today.getDate() < birthDate.getDate())) {
        age--;
    }
    return age;
}

async function uploadDocToCloudinary(fileObj, fallbackValue, subfolder) {
    if (fileObj && fileObj.buffer) {
        const b64 = Buffer.from(fileObj.buffer).toString('base64');
        const dataURI = `data:${fileObj.mimetype};base64,${b64}`;
        const result = await cloudinary.uploader.upload(dataURI, {
            folder: `medipulse/delivery_partners/${subfolder}`
        });
        return result.secure_url;
    }
    if (typeof fallbackValue === 'string' && fallbackValue.startsWith('data:image/')) {
        const result = await cloudinary.uploader.upload(fallbackValue, {
            folder: `medipulse/delivery_partners/${subfolder}`
        });
        return result.secure_url;
    }
    return typeof fallbackValue === 'string' ? fallbackValue.trim() : '';
}

exports.registerDeliveryBoy = async (req, res) => {
    try {
        const {
            first_name,
            last_name,
            email,
            password,
            phone,
            address,
            dob,
            is_18_plus,
            aadhar_number,
            education,
            has_vehicle,
            vehicle_number,
            driving_license_number,
            profile_img: bodyProfileImg,
            aadhar_card_img: bodyAadharImg,
            driving_license_img: bodyLicenseImg
        } = req.body;

        const normalizedEmail = typeof email === 'string' ? email.trim().toLowerCase() : '';
        const cleanAadhar = typeof aadhar_number === 'string' ? aadhar_number.replace(/\s+/g, '') : '';
        const is18Confirmed = is_18_plus === true || String(is_18_plus).toLowerCase() === 'true';
        const hasVehicleBool = has_vehicle === undefined ? true : (has_vehicle === true || String(has_vehicle).toLowerCase() === 'true');

        if (!first_name || !last_name || !normalizedEmail || !password || !phone || !address || !dob) {
            return res.status(400).json({
                success: false,
                message: 'First name, last name, email, password, phone, address, and DOB are required'
            });
        }

        const age = calculateAgeFromDob(dob);
        if (age < 18 || !is18Confirmed) {
            return res.status(400).json({
                success: false,
                message: 'You must be 18 years or above to register as a delivery partner'
            });
        }

        if (!/^[2-9]\d{11}$/.test(cleanAadhar)) {
            return res.status(400).json({
                success: false,
                message: 'Please enter a valid 12-digit Aadhaar card number'
            });
        }

        if (!ELIGIBLE_EDUCATIONS.includes(String(education || '').trim())) {
            return res.status(400).json({
                success: false,
                message: 'Minimum 12th Pass educational qualification is required'
            });
        }

        if (hasVehicleBool && (!driving_license_number || !driving_license_number.trim())) {
            return res.status(400).json({
                success: false,
                message: 'Driving licence number is required when you own a vehicle'
            });
        }

        const files = req.files || {};
        const aadharFile = files.aadhar_card_img?.[0];
        const profileFile = files.profile_img?.[0];
        const licenseFile = files.driving_license_img?.[0];

        if (!aadharFile && !bodyAadharImg) {
            return res.status(400).json({ success: false, message: 'Please upload your Aadhaar card photo' });
        }
        if (!profileFile && !bodyProfileImg) {
            return res.status(400).json({ success: false, message: 'Please upload your profile photo (DP)' });
        }

        const existingUser = await DeliveryBoy.findOne({ email: normalizedEmail });
        if (existingUser) {
            return res.status(400).json({ success: false, message: 'Email already exists' });
        }

        const [aadharUrl, profileUrl, licenseUrl] = await Promise.all([
            uploadDocToCloudinary(aadharFile, bodyAadharImg, 'aadhar'),
            uploadDocToCloudinary(profileFile, bodyProfileImg, 'profiles'),
            hasVehicleBool
                ? uploadDocToCloudinary(licenseFile, bodyLicenseImg, 'licenses')
                : Promise.resolve('')
        ]);

        const salt = await bcrypt.genSalt(10);
        const hashedPassword = await bcrypt.hash(password, salt);

        const newDeliveryBoy = new DeliveryBoy({
            first_name: first_name.trim(),
            last_name: last_name.trim(),
            email: normalizedEmail,
            password: hashedPassword,
            phone: phone.trim(),
            address: address.trim(),
            dob: new Date(dob),
            is_18_plus: true,
            aadhar_number: cleanAadhar,
            aadhar_card_img: aadharUrl,
            aadhar_verified: true,
            education: String(education).trim(),
            has_vehicle: hasVehicleBool,
            vehicle_number: hasVehicleBool
                ? (vehicle_number && vehicle_number.trim() ? vehicle_number.trim() : 'Personal Vehicle')
                : 'No Vehicle (Bicycle / On Foot)',
            driving_license_number: hasVehicleBool ? driving_license_number.trim().toUpperCase() : '',
            driving_license_img: licenseUrl,
            profile_img: profileUrl,
            dp_activated: false, // DP activates after Admin approval
            status: 'offline',
            approval_status: 'pending'
        });
        await newDeliveryBoy.save();

        res.status(201).json({
            success: true,
            pendingApproval: true,
            message: 'Application submitted to Admin! Your DP and account will activate once approved.'
        });
    } catch (error) {
        res.status(500).json({ success: false, message: 'Server error', error: error.message });
    }
};

exports.loginDeliveryBoy = async (req, res) => {
    try {
        const { email, password } = req.body;
        const normalizedEmail = typeof email === 'string' ? email.trim().toLowerCase() : '';
        if (!normalizedEmail || !password) {
            return res.status(400).json({ success: false, message: 'Email and password are required' });
        }

        const deliveryBoy = await DeliveryBoy.findOne({ email: normalizedEmail });
        if (!deliveryBoy) return res.status(400).json({ success: false, message: 'Invalid credentials' });

        const isMatch = await bcrypt.compare(password, deliveryBoy.password);
        if (!isMatch) return res.status(400).json({ success: false, message: 'Invalid credentials' });

        if (deliveryBoy.approval_status === 'pending') {
            return res.status(403).json({
                success: false,
                approval_status: 'pending',
                message: 'Your registration request is pending Admin approval. Please wait for approval before logging in.'
            });
        }

        if (deliveryBoy.approval_status === 'rejected') {
            const reason = deliveryBoy.rejection_reason ? `: ${deliveryBoy.rejection_reason}` : '.';
            return res.status(403).json({
                success: false,
                approval_status: 'rejected',
                message: `Your registration request was rejected by Admin${reason}`
            });
        }

        if (deliveryBoy.status === 'offline') {
            deliveryBoy.status = 'available';
            await deliveryBoy.save();
        }

        const token = jwt.sign({ id: deliveryBoy._id, role: 'delivery' }, process.env.JWT_SECRET || 'secret', { expiresIn: '7d' });
        const safePartner = deliveryBoy.toObject();
        delete safePartner.password;

        res.status(200).json({ success: true, message: 'Login successful', token, deliveryBoy: safePartner });
    } catch (error) {
        res.status(500).json({ success: false, message: 'Server error', error: error.message });
    }
};

// Admin: Get all delivery partner registration requests
exports.getAllDeliveryPartners = async (req, res) => {
    try {
        const partners = await DeliveryBoy.find()
            .select('-password')
            .sort({ createdAt: -1 });
        res.status(200).json({
            success: true,
            partners
        });
    } catch (error) {
        res.status(500).json({ success: false, message: 'Failed to fetch delivery partners', error: error.message });
    }
};

// Admin: Approve delivery partner
exports.approveDeliveryPartner = async (req, res) => {
    try {
        const partner = await DeliveryBoy.findById(req.params.id);
        if (!partner) {
            return res.status(404).json({ success: false, message: 'Delivery partner not found' });
        }

        partner.approval_status = 'approved';
        partner.rejection_reason = '';
        partner.approved_at = new Date();
        partner.dp_activated = Boolean(partner.profile_img);
        if (partner.status === 'offline') {
            partner.status = 'available';
        }
        await partner.save();

        const safePartner = partner.toObject();
        delete safePartner.password;

        let emailSent = false;
        try {
            await sendDeliveryPartnerApprovedEmail({
                to: partner.email,
                partnerName: `${partner.first_name || ''} ${partner.last_name || ''}`.trim() || 'Partner',
                dpActivated: partner.dp_activated,
                hasVehicle: partner.has_vehicle,
                vehicleNumber: partner.vehicle_number
            });
            emailSent = true;
        } catch (emailErr) {
            console.error('[Delivery] Approval email failed:', emailErr.message);
        }

        res.status(200).json({
            success: true,
            emailSent,
            message: emailSent
                ? `${partner.first_name} ${partner.last_name} approved & confirmation email sent!`
                : `${partner.first_name} ${partner.last_name} approved (email notification failed to send)`,
            partner: safePartner
        });
    } catch (error) {
        res.status(500).json({ success: false, message: 'Failed to approve delivery partner', error: error.message });
    }
};

// Admin: Reject delivery partner
exports.rejectDeliveryPartner = async (req, res) => {
    try {
        const { reason } = req.body || {};
        const partner = await DeliveryBoy.findById(req.params.id);
        if (!partner) {
            return res.status(404).json({ success: false, message: 'Delivery partner not found' });
        }

        const cleanReason = typeof reason === 'string' && reason.trim()
            ? reason.trim()
            : 'Application did not meet onboarding requirements';

        partner.approval_status = 'rejected';
        partner.status = 'offline';
        partner.dp_activated = false;
        partner.rejection_reason = cleanReason;
        await partner.save();

        const safePartner = partner.toObject();
        delete safePartner.password;

        let emailSent = false;
        try {
            await sendDeliveryPartnerRejectedEmail({
                to: partner.email,
                partnerName: `${partner.first_name || ''} ${partner.last_name || ''}`.trim() || 'Applicant',
                reason: cleanReason
            });
            emailSent = true;
        } catch (emailErr) {
            console.error('[Delivery] Rejection email failed:', emailErr.message);
        }

        res.status(200).json({
            success: true,
            emailSent,
            message: emailSent
                ? `${partner.first_name} ${partner.last_name} rejected & email notification sent`
                : `${partner.first_name} ${partner.last_name} rejected (email notification failed to send)`,
            partner: safePartner
        });
    } catch (error) {
        res.status(500).json({ success: false, message: 'Failed to reject delivery partner', error: error.message });
    }
};

exports.getMyAssignedOrders = async (req, res) => {
    try {
        const delivery_boy_id = req.user.id;
        // Delivery Panel receives Pharmacist-packed orders AND Exchange/Return orders (requested pickup -> approved -> completed)
        const orders = await Order.find({
            $or: [
                { delivery_boy_id },
                { delivery_boy_id: null, status: 'packed' },
                { 'items.exchange_status': { $in: ['requested', 'approved', 'completed'] } }
            ]
        }).populate('user_id', 'first_name last_name phone email').sort({ placed_at: -1 });
        res.status(200).json({ success: true, orders });
    } catch (error) {
        res.status(500).json({ success: false, message: 'Server error', error: error.message });
    }
};

exports.getAvailableOrders = async (req, res) => {
    try {
        const orders = await Order.find({
            delivery_boy_id: null,
            status: 'packed'
        })
            .populate('user_id', 'first_name last_name phone email')
            .sort({ placed_at: -1 });
        res.status(200).json({ success: true, orders });
    } catch (error) {
        res.status(500).json({ success: false, message: 'Server error', error: error.message });
    }
};

exports.acceptOrder = async (req, res) => {
    try {
        const delivery_boy_id = req.user.id;
        const { order_id } = req.params;

        const order = await Order.findOneAndUpdate(
            {
                _id: order_id,
                delivery_boy_id: null,
                status: 'packed'
            },
            { $set: { delivery_boy_id } },
            { returnDocument: 'after' }
        ).populate('user_id', 'first_name last_name phone email');

        if (!order) {
            return res.status(409).json({
                success: false,
                message: 'Order already accepted by another partner or unavailable'
            });
        }

        await DeliveryBoy.findByIdAndUpdate(delivery_boy_id, { status: 'busy' });
        res.status(200).json({
            success: true,
            message: 'Pickup accepted! Order added to your active queue.',
            order
        });
    } catch (error) {
        res.status(500).json({ success: false, message: 'Server error', error: error.message });
    }
};

exports.updateOrderStatus = async (req, res) => {
    try {
        const delivery_boy_id = req.user.id;
        const { order_id } = req.params;
        const { status, place } = req.body;
        const cleanPlace = typeof place === 'string' ? place.trim() : '';

        const validStatuses = ['processing', 'shipped', 'in_transit', 'out_for_delivery', 'delivered'];
        if (!validStatuses.includes(status)) {
            return res.status(400).json({ success: false, message: 'Invalid status for delivery boy' });
        }

        const order = await Order.findOne({
            _id: order_id,
            $or: [{ delivery_boy_id }, { delivery_boy_id: null }]
        }).populate('user_id', 'first_name last_name phone email');
        if (!order) return res.status(404).json({ success: false, message: 'Order not found or assigned to another partner' });

        // Order cannot enter delivery movement until Pharmacist accepts & packs it
        if (['paid', 'pending'].includes(order.status)) {
            return res.status(400).json({
                success: false,
                message: 'Order must be accepted & packed by Pharmacist first'
            });
        }

        if (!order.delivery_boy_id) {
            order.delivery_boy_id = delivery_boy_id;
            await DeliveryBoy.findByIdAndUpdate(delivery_boy_id, { status: 'busy' });
        }

        if (!order.tracking) order.tracking = {};
        if (!Array.isArray(order.tracking.transit_history)) order.tracking.transit_history = [];
        const now = new Date();

        if (status === 'processing') {
            order.status = 'processing';
            order.tracking.processing_at = now;
        }

        if (status === 'shipped') {
            order.status = 'shipped';
            order.tracking.shipped_at = now;
            if (cleanPlace) {
                order.tracking.shipped_place = cleanPlace;
            }
            order.tracking.transit_history.push({
                stage: 'shipped',
                place: cleanPlace,
                timestamp: now
            });
        }

        if (status === 'in_transit') {
            if (!cleanPlace) {
                return res.status(400).json({
                    success: false,
                    message: 'Please enter the place/city (e.g. Ranchi) before proceeding further'
                });
            }
            if (!order.tracking.shipped_at) {
                order.tracking.shipped_at = now;
            }
            order.status = 'in_transit';
            order.tracking.in_transit_at = now;
            order.tracking.in_transit_place = cleanPlace;
            order.tracking.transit_history.push({
                stage: 'in_transit',
                place: cleanPlace,
                timestamp: now
            });
        }

        if (status === 'out_for_delivery') {
            if (!cleanPlace && !order.tracking.out_for_delivery_place) {
                return res.status(400).json({
                    success: false,
                    message: 'Please enter the delivery place/city (e.g. Jamshedpur) for Out for Delivery'
                });
            }
            if (!order.tracking.shipped_at) {
                order.tracking.shipped_at = now;
            }
            const hubPlace = cleanPlace || order.tracking.out_for_delivery_place;
            order.status = 'out_for_delivery';
            order.tracking.out_for_delivery_at = now;
            order.tracking.out_for_delivery_place = hubPlace;
            order.tracking.transit_history.push({
                stage: 'out_for_delivery',
                place: hubPlace,
                timestamp: now
            });

            // Generate 6-digit Delivery OTP & open OTP verification window
            const otp = Math.floor(100000 + Math.random() * 900000).toString();
            order.delivery_otp = otp;
            order.is_otp_verified = false;
            order.estimated_delivery_minutes = 25;
            order.estimated_delivery_time = new Date(Date.now() + 25 * 60000);

            const user = order.user_id || await User.findById(order.user_id);
            const deliveryBoy = await DeliveryBoy.findById(delivery_boy_id);
            if (user && user.email) {
                sendDeliveryOtpEmail({
                    to: user.email,
                    userName: `${user.first_name || 'Customer'} ${user.last_name || ''}`.trim(),
                    orderId: order._id.toString(),
                    otp: otp,
                    estimatedMinutes: 25,
                    address: order.delivery_address,
                    deliveryBoyName: deliveryBoy ? `${deliveryBoy.first_name} ${deliveryBoy.last_name}` : '',
                    deliveryBoyPhone: deliveryBoy ? deliveryBoy.phone : ''
                }).catch(err => console.error('Failed sending delivery OTP email (non-fatal):', err.message));
            }
        }

        if (status === 'delivered') {
            if (!order.is_otp_verified) {
                return res.status(400).json({
                    success: false,
                    message: 'Delivery OTP verification required. Please verify customer OTP first.'
                });
            }
            order.status = 'delivered';
            order.tracking.delivered_at = now;
            if (order.payment_mode === 'COD') {
                order.payment_status = 'paid';
            }
            await DeliveryBoy.findByIdAndUpdate(delivery_boy_id, { status: 'available' });
        }

        order.markModified('tracking');
        await order.save();
        res.status(200).json({ success: true, message: 'Order updated', order });
    } catch (error) {
        res.status(500).json({ success: false, message: 'Server error', error: error.message });
    }
};

exports.verifyOtpAndDeliver = async (req, res) => {
    try {
        const delivery_boy_id = req.user.id;
        const { order_id } = req.params;
        const { otp } = req.body;

        if (!otp) {
            return res.status(400).json({ success: false, message: 'Please enter the 6-digit OTP' });
        }

        const order = await Order.findOne({ _id: order_id, delivery_boy_id })
            .populate('user_id', 'first_name last_name phone email');
        if (!order) {
            return res.status(404).json({ success: false, message: 'Order not found or not assigned to you' });
        }

        if (!order.delivery_otp) {
            return res.status(400).json({ success: false, message: 'No OTP generated for this order' });
        }

        if (order.delivery_otp.trim() !== otp.toString().trim()) {
            return res.status(400).json({ success: false, message: 'Invalid OTP! Please ask customer for the 6-digit OTP sent to their email.' });
        }

        order.is_otp_verified = true;
        order.status = 'delivered';
        if (!order.tracking) order.tracking = {};
        order.tracking.delivered_at = new Date();
        order.markModified('tracking');
        
        if (order.payment_mode === 'COD') {
            order.payment_status = 'paid';
        }

        await order.save();
        // Free up delivery boy only if no active undelivered orders remain
        const remainingCount = await Order.countDocuments({
            delivery_boy_id,
            status: { $nin: ['delivered', 'cancelled'] }
        });
        await DeliveryBoy.findByIdAndUpdate(delivery_boy_id, {
            status: remainingCount === 0 ? 'available' : 'busy'
        });

        res.status(200).json({
            success: true,
            message: '✅ OTP verified successfully! Order marked as DELIVERED.',
            order
        });
    } catch (error) {
        res.status(500).json({ success: false, message: 'Server error', error: error.message });
    }
};

const EXCHANGE_DELIVERY_STAGES = [
    'pickup_photo_sent',
    'pickup_completed',
    'exchange_delivered',
    'return_picked_up'
];

async function uploadExchangeProofPhoto(fileObj, fallbackBase64) {
    if (fileObj && fileObj.buffer) {
        const b64 = Buffer.from(fileObj.buffer).toString('base64');
        const dataURI = `data:${fileObj.mimetype || 'image/jpeg'};base64,${b64}`;
        try {
            const result = await cloudinary.uploader.upload(dataURI, {
                folder: 'medipulse/exchange_return_proofs'
            });
            return result.secure_url;
        } catch (cloudErr) {
            console.warn('[Delivery] Cloudinary exchange proof upload fallback:', cloudErr.message);
            return dataURI;
        }
    }
    if (typeof fallbackBase64 === 'string' && fallbackBase64.startsWith('data:image/')) {
        try {
            const result = await cloudinary.uploader.upload(fallbackBase64, {
                folder: 'medipulse/exchange_return_proofs'
            });
            return result.secure_url;
        } catch {
            return fallbackBase64;
        }
    }
    return '';
}

exports.updateExchangeReturnStage = async (req, res) => {
    try {
        const delivery_boy_id = req.user.id;
        const { order_id } = req.params;
        const { item_index, medicine_id, stage, customer_upi, send_to, photo_base64 } = req.body || {};

        if (!EXCHANGE_DELIVERY_STAGES.includes(stage)) {
            return res.status(400).json({ success: false, message: 'Invalid exchange/return stage' });
        }

        const order = await Order.findById(order_id).populate('user_id', 'first_name last_name phone email');
        if (!order) {
            return res.status(404).json({ success: false, message: 'Order not found' });
        }

        if (!order.delivery_boy_id) {
            order.delivery_boy_id = delivery_boy_id;
        }

        let idx = Number.isInteger(Number(item_index)) ? Number(item_index) : -1;
        if (idx < 0 || idx >= order.items.length) {
            idx = order.items.findIndex((it) => String(it.medicine_id) === String(medicine_id));
        }
        if (idx === -1) {
            idx = order.items.findIndex((it) => it.exchange_status && it.exchange_status !== 'none');
        }
        if (idx === -1 || !order.items[idx]) {
            return res.status(404).json({ success: false, message: 'Exchange/Return item not found' });
        }

        const item = order.items[idx];
        if (item.exchange_status === 'rejected') {
            return res.status(400).json({
                success: false,
                message: 'This exchange/return request was rejected by the Pharmacist'
            });
        }

        const now = new Date();
        if (!item.exchange_stage_timestamps) item.exchange_stage_timestamps = {};

        const photoUrl = await uploadExchangeProofPhoto(req.file, photo_base64);
        const recipient = ['pharmacist', 'delivery_team', 'both'].includes(send_to) ? send_to : 'pharmacist';

        if (photoUrl) {
            item.exchange_photo_sent_to = recipient;
            if (stage === 'pickup_photo_sent' || stage === 'pickup_completed' || stage === 'return_picked_up') {
                item.exchange_pickup_photo = photoUrl;
            } else if (stage === 'exchange_delivered') {
                item.exchange_delivered_photo = photoUrl;
            }
        }

        if (stage === 'pickup_photo_sent' || stage === 'pickup_completed') {
            if (!photoUrl && !item.exchange_pickup_photo) {
                return res.status(400).json({
                    success: false,
                    message: 'Please capture or upload the pickup image to send to the Pharmacist'
                });
            }
            item.exchange_stage = 'pickup_photo_sent';
            item.exchange_status = 'requested';
            item.exchange_stage_timestamps.pickup_at = now;
        } else if (stage === 'exchange_delivered') {
            if (item.exchange_status !== 'approved' && item.exchange_stage !== 'new_medicine_approved') {
                return res.status(400).json({
                    success: false,
                    message: 'Waiting for Pharmacist to verify the pickup photo and approve the new medicine first'
                });
            }
            item.exchange_stage = 'exchange_delivered';
            item.exchange_status = 'completed';
            item.exchange_stage_timestamps.delivered_at = now;
        } else if (stage === 'return_picked_up') {
            if (!photoUrl && !item.exchange_pickup_photo && !item.exchange_user_photo) {
                return res.status(400).json({
                    success: false,
                    message: 'Please capture or upload the return pickup photo to send to Pharmacist'
                });
            }
            item.exchange_stage = 'return_picked_up';
            item.exchange_status = 'approved';
            item.exchange_stage_timestamps.pickup_at = now;
            if (typeof customer_upi === 'string' && customer_upi.trim()) {
                item.exchange_customer_upi = customer_upi.trim();
            }
            if (!item.exchange_refund_amount) {
                item.exchange_refund_amount = Number(item.subtotal || 0);
            }
            if (!item.exchange_refund_status) {
                item.exchange_refund_status = 'pending';
            }
        }

        order.markModified('items');
        await order.save();

        const msgMap = {
            pickup_photo_sent: 'Pickup photo captured & sent to Pharmacist for New Medicine approval!',
            pickup_completed: 'Pickup photo sent to Pharmacist!',
            exchange_delivered: 'New medicine delivered & exchange completed!',
            return_picked_up: 'Return picked up & photo sent to Pharmacist for UPI Refund approval!'
        };

        res.status(200).json({
            success: true,
            message: msgMap[stage] || 'Exchange/Return updated',
            order
        });
    } catch (error) {
        console.error('[Delivery] Exchange/Return stage error:', error);
        res.status(500).json({ success: false, message: 'Server error', error: error.message });
    }
};

