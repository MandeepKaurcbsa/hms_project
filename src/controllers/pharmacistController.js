const Pharmacist = require("../models/pharmacistModel");
const Order = require("../models/orderModel");
const Medicine = require("../models/medicineModel");
const User = require("../models/userModel");
const Doctor = require("../models/doctorModel");
const { sendReturnUpiRefundEmail } = require("../services/emailService");
const bcrypt = require("bcryptjs");
const jwt = require("jsonwebtoken");
const cloudinary = require("../config/cloudinary");

// Pharmacist Login
exports.pharmacistLogin = async (req, res) => {
    try {
        const { email, password } = req.body;

        // Validate input
        if (!email || !password) {
            return res.status(400).json({
                message: "Email and password are required"
            });
        }

        // Check pharmacist exists
        const pharmacist = await Pharmacist.findOne({ email });

        if (!pharmacist) {
            return res.status(404).json({
                message: "Pharmacist not found"
            });
        }

        // Check account status
        if (pharmacist.status !== "active") {
            return res.status(403).json({
                message: "Account is inactive. Please contact admin."
            });
        }

        // Compare password
        const isMatch = await bcrypt.compare(
            password,
            pharmacist.password
        );

        if (!isMatch) {
            return res.status(401).json({
                message: "Invalid credentials"
            });
        }

        // Update last login
        pharmacist.last_login = new Date();
        await pharmacist.save();

        // Generate JWT
        const token = jwt.sign(
            {
                id: pharmacist._id,
                role: "pharmacist"
            },
            process.env.JWT_SECRET,
            {
                expiresIn: "7d"
            }
        );

        res.status(200).json({
            message: "Login successful",
            token,
            pharmacist: {
                _id: pharmacist._id,
                first_name: pharmacist.first_name,
                last_name: pharmacist.last_name,
                email: pharmacist.email,
                pharmacy_name: pharmacist.pharmacy_name,
                status: pharmacist.status,
                is_verified: pharmacist.is_verified
            }
        });

    } catch (error) {
        res.status(500).json({
            message: "Error logging in pharmacist",
            error: error.message
        });
    }
};

// Get Logged-in Pharmacist Profile
exports.getPharmacistProfile = async (req, res) => {
    try {

        const pharmacist = await Pharmacist.findById(req.user.id)
            .select("-password -last_login");

        if (!pharmacist) {
            return res.status(404).json({
                message: "Pharmacist not found"
            });
        }

        res.status(200).json({
            message: "Profile fetched successfully",
            pharmacist
        });

    } catch (error) {
        res.status(500).json({
            message: "Error fetching profile",
            error: error.message
        });
    }
};

// Get Single Pharmacist By ID
exports.getSinglePharmacist = async (req, res) => {
    try {

        const pharmacist = await Pharmacist.findById(req.params.id)
            .select("-password");

        if (!pharmacist) {
            return res.status(404).json({
                message: "Pharmacist not found"
            });
        }

        res.status(200).json({
            message: "Pharmacist fetched successfully",
            pharmacist
        });

    } catch (error) {
        res.status(500).json({
            message: "Error fetching pharmacist",
            error: error.message
        });
    }
};

// Get All Pharmacists
exports.getAllPharmacists = async (req, res) => {
    try {

        const pharmacists = await Pharmacist.find()
            .select("-password")
            .sort({ createdAt: -1 });

        res.status(200).json({
            message: "Pharmacists fetched successfully",
            total_pharmacists: pharmacists.length,
            pharmacists
        });

    } catch (error) {
        res.status(500).json({
            message: "Error fetching pharmacists",
            error: error.message
        });
    }
};

// Update Pharmacist Profile
exports.updatePharmacistProfile = async (req, res) => {
    try {
        const pharmacist = await Pharmacist.findById(req.user.id);

        if (!pharmacist) {
            return res.status(404).json({
                message: "Pharmacist not found"
            });
        }

        if (req.file) {
            const b64 = Buffer.from(req.file.buffer).toString('base64');
            let dataURI = "data:" + req.file.mimetype + ";base64," + b64;
            const result = await cloudinary.uploader.upload(dataURI, {
                folder: 'medipulse/pharmacists'
            });
            pharmacist.profile_img = result.secure_url;
        }

        const allowedUpdates = [
            "phone",
            "address",
            "profile_img",
            "working_days",
            "work_time_start",
            "work_time_end",
            "pharmacy_name"
        ];

        allowedUpdates.forEach(field => {
            if (req.body[field] !== undefined) {
                if (field === "working_days" && typeof req.body[field] === "string") {
                    try {
                        pharmacist[field] = JSON.parse(req.body[field]);
                    } catch (e) {
                        pharmacist[field] = req.body[field].split(',').map(d => d.trim()).filter(Boolean);
                    }
                } else {
                    pharmacist[field] = req.body[field];
                }
            }
        });

        await pharmacist.save();

        const updatedPharmacist = pharmacist.toObject();
        delete updatedPharmacist.password;
        delete updatedPharmacist.last_login;

        res.status(200).json({
            message: "Profile updated successfully",
            pharmacist: updatedPharmacist
        });

    } catch (error) {
        res.status(500).json({
            message: "Error updating profile",
            error: error.message
        });
    }
};

// Change Password
exports.changePassword = async (req, res) => {
    try {

        const { currentPassword, newPassword } = req.body;

        if (!currentPassword || !newPassword) {
            return res.status(400).json({
                message: "Current password and new password are required"
            });
        }

        const pharmacist = await Pharmacist.findById(req.user.id);

        if (!pharmacist) {
            return res.status(404).json({
                message: "Pharmacist not found"
            });
        }

        // Verify current password
        const isMatch = await bcrypt.compare(
            currentPassword,
            pharmacist.password
        );

        if (!isMatch) {
            return res.status(400).json({
                message: "Current password is incorrect"
            });
        }

        // Prevent same password
        const isSamePassword = await bcrypt.compare(
            newPassword,
            pharmacist.password
        );

        if (isSamePassword) {
            return res.status(400).json({
                message: "New password cannot be the same as the current password"
            });
        }

        // Hash new password
        pharmacist.password = await bcrypt.hash(newPassword, 10);

        await pharmacist.save();

        res.status(200).json({
            message: "Password changed successfully"
        });

    } catch (error) {
        res.status(500).json({
            message: "Error changing password",
            error: error.message
        });
    }
};

//update pharmist status by admin 

exports.updatePharmacistStatus = async (req, res) => {
    try {

        const { status } = req.body;

        const validStatuses = [
            "active",
            "inactive",
            "on-leave",
            "blocked"
        ];

        if (!validStatuses.includes(status)) {
            return res.status(400).json({
                message: "Invalid status"
            });
        }

        const pharmacist = await Pharmacist.findById(req.params.id);

        if (!pharmacist) {
            return res.status(404).json({
                message: "Pharmacist not found"
            });
        }

        pharmacist.status = status;

        await pharmacist.save();

        res.status(200).json({
            message: `Pharmacist status updated to ${status}`,
            pharmacist
        });

    } catch (error) {
        res.status(500).json({
            message: "Error updating pharmacist status",
            error: error.message
        });
    }
};

//verify pharmacist account 
exports.verifyPharmacist = async (req, res) => {
    try {

        const pharmacist = await Pharmacist.findById(req.params.id);

        if (!pharmacist) {
            return res.status(404).json({
                message: "Pharmacist not found"
            });
        }

        pharmacist.is_verified = true;

        await pharmacist.save();

        res.status(200).json({
            message: "Pharmacist verified successfully",
            pharmacist
        });

    } catch (error) {
        res.status(500).json({
            message: "Error verifying pharmacist",
            error: error.message
        });
    }
};

// Reset Pharmacist Password (unauthenticated / forgot password)
exports.resetPassword = async (req, res) => {
    try {
        const { email, newPassword } = req.body;

        if (!email || !newPassword) {
            return res.status(400).json({
                message: "Email and new password are required"
            });
        }

        if (newPassword.length < 6) {
            return res.status(400).json({
                message: "New password must be at least 6 characters long"
            });
        }

        const pharmacist = await Pharmacist.findOne({ email: email.toLowerCase().trim() });

        if (!pharmacist) {
            return res.status(404).json({
                message: "Pharmacist account with this email not found"
            });
        }

        // Hash new password
        const hashedPassword = await bcrypt.hash(newPassword, 10);
        pharmacist.password = hashedPassword;

        await pharmacist.save();

        res.status(200).json({
            message: "Password reset successfully. You can now login with your new password."
        });

    } catch (error) {
        res.status(500).json({
            message: "Error resetting password",
            error: error.message
        });
    }
};

// Get customer medicine orders for Pharmacist stock check & Accept (Pack)
exports.getCustomerMedicineOrders = async (req, res) => {
    try {
        const orders = await Order.find({ status: { $ne: 'cancelled' } })
            .populate('user_id', 'first_name last_name phone email')
            .populate('delivery_boy_id', 'first_name last_name phone vehicle_number')
            .sort({ placed_at: -1 })
            .lean();

        const medicineIds = Array.from(
            new Set(
                orders.flatMap((o) => (o.items || []).map((it) => it.medicine_id).filter(Boolean))
            )
        );
        const medicines = await Medicine.find({ _id: { $in: medicineIds } })
            .select('_id stock_available status')
            .lean();
        const stockMap = new Map(medicines.map((m) => [String(m._id), m]));

        const enriched = orders.map((ord) => ({
            ...ord,
            items: (ord.items || []).map((it) => {
                const med = stockMap.get(String(it.medicine_id));
                return {
                    ...it,
                    current_stock: med ? Number(med.stock_available || 0) : null,
                    has_enough_stock: ord.stock_deducted
                        ? true
                        : (med ? Number(med.stock_available || 0) >= Number(it.quantity || 1) : true),
                };
            }),
        }));

        res.status(200).json({ success: true, orders: enriched });
    } catch (error) {
        res.status(500).json({
            success: false,
            message: "Failed to fetch customer medicine orders",
            error: error.message
        });
    }
};

// Pharmacist Accept Order === Packed (checks & deducts inventory stock, then sends to Delivery Panel)
exports.acceptAndPackOrder = async (req, res) => {
    try {
        const { order_id } = req.params;
        const order = await Order.findById(order_id)
            .populate('user_id', 'first_name last_name phone email');

        if (!order) {
            return res.status(404).json({ success: false, message: "Order not found" });
        }

        if (!['paid', 'pending'].includes(order.status)) {
            return res.status(400).json({
                success: false,
                message: `Order is already ${order.status}`
            });
        }

        // Deduct stock only if not already deducted at order placement (avoid double deduction)
        if (!order.stock_deducted) {
            for (const item of order.items || []) {
                if (!item.medicine_id) continue;
                const medicine = await Medicine.findById(item.medicine_id);
                if (medicine) {
                    const needed = Number(item.quantity || 1);
                    if (Number(medicine.stock_available || 0) < needed) {
                        return res.status(400).json({
                            success: false,
                            message: `Insufficient stock for ${item.medicine_name}: available ${medicine.stock_available}, needed ${needed}`
                        });
                    }
                }
            }

            for (const item of order.items || []) {
                if (!item.medicine_id) continue;
                const needed = Number(item.quantity || 1);
                await Medicine.findByIdAndUpdate(item.medicine_id, {
                    $inc: { stock_available: -needed }
                });
            }
            order.stock_deducted = true;
        }

        // accept === packed -> moves order to Delivery Panel (Pending)
        const now = new Date();
        order.status = 'packed';
        if (!order.tracking) order.tracking = {};
        order.tracking.packed_at = now;
        order.tracking.packed_by = req.user.id;
        order.markModified('tracking');
        await order.save();

        res.status(200).json({
            success: true,
            message: "Order accepted & marked Packed! Sent to Delivery Panel.",
            order
        });
    } catch (error) {
        res.status(500).json({
            success: false,
            message: "Failed to pack order",
            error: error.message
        });
    }
};

// Pharmacist: Get all Exchange & Return requests with live stock availability
exports.getExchangeReturnsForPharmacist = async (req, res) => {
    try {
        const orders = await Order.find({
            'items.exchange_status': { $in: ['requested', 'approved', 'rejected', 'completed'] }
        })
            .populate('user_id', 'first_name last_name phone email')
            .populate('delivery_boy_id', 'first_name last_name phone')
            .sort({ updatedAt: -1 })
            .lean();

        const medIds = Array.from(
            new Set(orders.flatMap((o) => (o.items || []).map((it) => it.medicine_id).filter(Boolean)))
        );
        const meds = await Medicine.find({ _id: { $in: medIds } }).select('_id stock_available').lean();
        const stockMap = new Map(meds.map((m) => [String(m._id), Number(m.stock_available || 0)]));

        const enriched = orders.map((o) => ({
            ...o,
            items: (o.items || []).map((it) => {
                const curStock = stockMap.has(String(it.medicine_id)) ? stockMap.get(String(it.medicine_id)) : null;
                return {
                    ...it,
                    current_stock: curStock,
                    has_enough_stock: it.exchange_type === 'exchange'
                        ? (it.exchange_stock_reserved || (curStock === null ? true : curStock >= Number(it.quantity || 1)))
                        : true,
                };
            }),
        }));

        res.status(200).json({ success: true, orders: enriched });
    } catch (error) {
        res.status(500).json({ success: false, message: 'Failed to load exchange & return requests', error: error.message });
    }
};

// Pharmacist: Approve Exchange (after pickup image is sent -> deducts replacement stock -> new medicine goes to customer)
// OR Approve Return UPI Refund (after user/delivery pickup photos -> marks UPI Refund Completed)
exports.approveExchangeReturn = async (req, res) => {
    try {
        const { order_id } = req.params;
        const { item_index, medicine_id, customer_upi } = req.body || {};

        const order = await Order.findById(order_id).populate('user_id', 'first_name last_name email phone');
        if (!order) return res.status(404).json({ success: false, message: 'Order not found' });

        let idx = Number.isInteger(Number(item_index)) ? Number(item_index) : -1;
        if (idx < 0 || idx >= order.items.length) {
            idx = order.items.findIndex(
                (it) => (!medicine_id || String(it.medicine_id) === String(medicine_id)) && ['requested', 'approved'].includes(it.exchange_status)
            );
        }
        if (idx === -1 || !order.items[idx]) {
            return res.status(404).json({ success: false, message: 'Exchange/Return item not found' });
        }

        const item = order.items[idx];
        const now = new Date();
        if (!item.exchange_stage_timestamps) item.exchange_stage_timestamps = {};

        if (item.exchange_type === 'exchange') {
            if (item.exchange_status === 'completed' || item.exchange_status === 'rejected') {
                return res.status(400).json({ success: false, message: `Exchange is already ${item.exchange_status}` });
            }
            if (!item.exchange_pickup_photo && item.exchange_stage !== 'pickup_photo_sent') {
                return res.status(400).json({
                    success: false,
                    message: 'Wait for Delivery Partner to capture and send the old medicine pickup image first'
                });
            }
            if (!item.exchange_stock_reserved && item.medicine_id) {
                const qty = Number(item.quantity || 1);
                const med = await Medicine.findOneAndUpdate(
                    { _id: item.medicine_id, stock_available: { $gte: qty } },
                    { $inc: { stock_available: -qty } },
                    { returnDocument: 'after' }
                );
                if (!med) {
                    return res.status(400).json({
                        success: false,
                        message: `Insufficient replacement stock for ${item.medicine_name} to approve new medicine`
                    });
                }
                item.exchange_stock_reserved = true;
            }

            item.exchange_status = 'approved';
            item.exchange_stage = 'new_medicine_approved';
            item.exchange_stage_timestamps.approved_at = now;

            order.markModified('items');
            await order.save();

            return res.status(200).json({
                success: true,
                message: 'Pickup image verified & New Medicine approved! Delivery Partner can now deliver replacement.',
                order
            });
        }

        // Return flow: User & Delivery Partner photos verified by Pharmacist -> Pharmacist approves UPI refund
        if (item.exchange_status === 'completed' || item.exchange_status === 'rejected') {
            return res.status(400).json({ success: false, message: `Return is already ${item.exchange_status}` });
        }

        const finalUpi = typeof customer_upi === 'string' && customer_upi.trim()
            ? customer_upi.trim()
            : (item.exchange_customer_upi || '').trim();

        if (!finalUpi) {
            return res.status(400).json({
                success: false,
                message: 'Customer UPI ID is required to approve UPI refund'
            });
        }

        item.exchange_customer_upi = finalUpi;
        item.exchange_refund_amount = Number(item.subtotal || item.exchange_refund_amount || 0);
        item.exchange_refund_status = 'completed';
        item.exchange_status = 'completed';
        item.exchange_stage = 'upi_refund_initiated';
        item.exchange_stage_timestamps.approved_at = now;
        item.exchange_stage_timestamps.refunded_at = now;

        order.markModified('items');
        await order.save();

        let emailSent = false;
        let recipientEmail = order.user_id?.email || '';
        let recipientName = order.user_id?.first_name
            ? `${order.user_id.first_name} ${order.user_id.last_name || ''}`.trim()
            : (order.delivery_address?.recipient_name || 'Customer');

        if (!recipientEmail && order.user_id) {
            const uid = typeof order.user_id === 'object' ? order.user_id._id : order.user_id;
            const userDoc = (await User.findById(uid).select('first_name last_name email').lean()) ||
                (await Doctor.findById(uid).select('first_name last_name email').lean());
            if (userDoc?.email) {
                recipientEmail = userDoc.email;
                recipientName = `${userDoc.first_name || 'Customer'} ${userDoc.last_name || ''}`.trim();
            }
        }

        if (recipientEmail) {
            try {
                await sendReturnUpiRefundEmail({
                    to: recipientEmail,
                    userName: recipientName,
                    orderId: order._id.toString(),
                    medicineName: item.medicine_name,
                    quantity: item.quantity,
                    refundAmount: item.exchange_refund_amount,
                    upiId: finalUpi,
                    reason: item.exchange_reason
                });
                emailSent = true;
            } catch (mailErr) {
                console.error('[Pharmacist] Return UPI refund email failed:', mailErr.message);
            }
        }

        res.status(200).json({
            success: true,
            emailSent,
            message: emailSent
                ? `Return verified & UPI refund of ₹${item.exchange_refund_amount} approved to ${finalUpi}! Refund email sent to customer.`
                : `Return verified & UPI refund of ₹${item.exchange_refund_amount} approved to ${finalUpi}!`,
            order
        });
    } catch (error) {
        res.status(500).json({ success: false, message: 'Failed to approve request', error: error.message });
    }
};

// Pharmacist: Reject Exchange or Return request
exports.rejectExchangeReturn = async (req, res) => {
    try {
        const { order_id } = req.params;
        const { item_index, medicine_id, reason } = req.body || {};

        const order = await Order.findById(order_id).populate('user_id', 'first_name last_name email phone');
        if (!order) return res.status(404).json({ success: false, message: 'Order not found' });

        let idx = Number.isInteger(Number(item_index)) ? Number(item_index) : -1;
        if (idx < 0 || idx >= order.items.length) {
            idx = order.items.findIndex(
                (it) => (!medicine_id || String(it.medicine_id) === String(medicine_id)) && it.exchange_status === 'requested'
            );
        }
        if (idx === -1 || !order.items[idx]) {
            return res.status(404).json({ success: false, message: 'Exchange/Return item not found' });
        }

        const item = order.items[idx];
        const now = new Date();
        item.exchange_status = 'rejected';
        item.exchange_stage = 'rejected_by_pharmacist';
        item.exchange_rejection_reason = typeof reason === 'string' && reason.trim()
            ? reason.trim()
            : 'Did not meet exchange/return eligibility';
        if (!item.exchange_stage_timestamps) item.exchange_stage_timestamps = {};
        item.exchange_stage_timestamps.rejected_at = now;

        order.markModified('items');
        await order.save();

        res.status(200).json({
            success: true,
            message: 'Request rejected and customer notified.',
            order
        });
    } catch (error) {
        res.status(500).json({ success: false, message: 'Failed to reject request', error: error.message });
    }
};

// Pharmacist: Restock returned/picked-up medicine after inspecting doorstep proof photo
exports.restockReturnedMedicine = async (req, res) => {
    try {
        const { order_id } = req.params;
        const { item_index } = req.body || {};

        const order = await Order.findById(order_id).populate('user_id', 'first_name last_name email phone');
        if (!order) return res.status(404).json({ success: false, message: 'Order not found' });

        const idx = Number(item_index);
        if (!Number.isInteger(idx) || !order.items[idx]) {
            return res.status(404).json({ success: false, message: 'Order item not found' });
        }

        const item = order.items[idx];
        if (item.exchange_restocked) {
            return res.status(400).json({ success: false, message: 'Item already restocked to inventory' });
        }
        if (!['pickup_photo_sent', 'pickup_completed', 'return_picked_up', 'upi_refund_initiated', 'exchange_delivered', 'completed'].includes(item.exchange_stage)) {
            return res.status(400).json({ success: false, message: 'Item has not been picked up by Delivery Partner yet' });
        }

        if (item.medicine_id) {
            await Medicine.findByIdAndUpdate(item.medicine_id, {
                $inc: { stock_available: Number(item.quantity || 1) }
            });
        }
        item.exchange_restocked = true;
        order.markModified('items');
        await order.save();

        res.status(200).json({
            success: true,
            message: `Restocked +${item.quantity} ${item.medicine_name} back into inventory!`,
            order
        });
    } catch (error) {
        res.status(500).json({ success: false, message: 'Failed to restock medicine', error: error.message });
    }
};

