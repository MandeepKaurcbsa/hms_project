const Wishlist = require("../models/wishlistModel");
const Medicine = require("../models/medicineModel");
const Doctor = require("../models/doctorModel");

// Get logged-in user's wishlist (medicines + doctors)
exports.getWishlist = async (req, res) => {
    try {
        const user_id = req.user.id;

        const wishlist = await Wishlist.findOne({ user_id });

        if (!wishlist || ((!wishlist.items || wishlist.items.length === 0) && (!wishlist.doctors || wishlist.doctors.length === 0))) {
            return res.status(200).json({
                success: true,
                total_items: 0,
                total_doctors: 0,
                total_all: 0,
                medicine_ids: [],
                doctor_ids: [],
                wishlist: [],
                doctor_wishlist: []
            });
        }

        const medicineIds = (wishlist.items || []).map(item => item.medicine_id);
        const doctorIds = (wishlist.doctors || []).map(item => item.doctor_id);

        const [medicines, doctors] = await Promise.all([
            medicineIds.length > 0 ? Medicine.find({ _id: { $in: medicineIds } }) : [],
            doctorIds.length > 0 ? Doctor.find({ _id: { $in: doctorIds } }).select("-password -last_login") : []
        ]);

        const medicineMap = new Map();
        medicines.forEach(med => {
            medicineMap.set(med._id.toString(), med);
        });

        const doctorMap = new Map();
        doctors.forEach(doc => {
            doctorMap.set(doc._id.toString(), doc);
        });

        const formattedItems = [];
        const validMedicineIds = [];

        (wishlist.items || []).forEach(item => {
            const med = medicineMap.get(item.medicine_id.toString());
            if (med) {
                validMedicineIds.push(item.medicine_id);
                formattedItems.push({
                    medicine_id: item.medicine_id,
                    added_at: item.added_at,
                    medicine: {
                        _id: med._id,
                        medicine_name: med.medicine_name,
                        generic_name: med.generic_name,
                        category: med.category,
                        manufacturer: med.manufacturer,
                        strength: med.strength,
                        unit: med.unit,
                        price: med.price,
                        stock_available: med.stock_available,
                        description: med.description,
                        medicine_image: med.medicine_image,
                        requires_prescription: med.requires_prescription,
                        status: med.status
                    }
                });
            }
        });

        const formattedDoctors = [];
        const validDoctorIds = [];

        (wishlist.doctors || []).forEach(item => {
            const doc = doctorMap.get(item.doctor_id.toString());
            if (doc) {
                validDoctorIds.push(item.doctor_id);
                formattedDoctors.push({
                    doctor_id: item.doctor_id,
                    added_at: item.added_at,
                    doctor: {
                        _id: doc._id,
                        first_name: doc.first_name,
                        last_name: doc.last_name,
                        specialization: doc.specialization,
                        department: doc.department,
                        qualification: doc.qualification,
                        experience_year: doc.experience_year,
                        consult_fee: doc.consult_fee,
                        consult_mode: doc.consult_mode,
                        available_days: doc.available_days,
                        work_time_start: doc.work_time_start,
                        work_time_end: doc.work_time_end,
                        visit_address: doc.visit_address,
                        profile_img: doc.profile_img,
                        status: doc.status
                    }
                });
            }
        });

        return res.status(200).json({
            success: true,
            total_items: formattedItems.length,
            total_doctors: formattedDoctors.length,
            total_all: formattedItems.length + formattedDoctors.length,
            medicine_ids: validMedicineIds,
            doctor_ids: validDoctorIds,
            wishlist: formattedItems,
            doctor_wishlist: formattedDoctors
        });
    } catch (error) {
        return res.status(500).json({
            success: false,
            message: "Failed to fetch wishlist.",
            error: error.message
        });
    }
};

// Toggle medicine in wishlist (Add if absent, Remove if present)
exports.toggleWishlistItem = async (req, res) => {
    try {
        const user_id = req.user.id;
        const { medicine_id } = req.body;

        if (!medicine_id) {
            return res.status(400).json({
                success: false,
                message: "Medicine ID is required."
            });
        }

        const medicine = await Medicine.findById(medicine_id);
        if (!medicine) {
            return res.status(404).json({
                success: false,
                message: "Medicine not found."
            });
        }

        let wishlist = await Wishlist.findOne({ user_id });

        if (!wishlist) {
            wishlist = new Wishlist({
                user_id,
                items: []
            });
        }

        const existingIndex = wishlist.items.findIndex(
            item => item.medicine_id.toString() === medicine_id.toString()
        );

        let in_wishlist = false;
        let message = "";

        if (existingIndex > -1) {
            // Remove
            wishlist.items.splice(existingIndex, 1);
            in_wishlist = false;
            message = "Medicine removed from wishlist.";
        } else {
            // Add
            wishlist.items.push({
                medicine_id,
                added_at: new Date()
            });
            in_wishlist = true;
            message = "Medicine added to wishlist.";
        }

        await wishlist.save();

        return res.status(200).json({
            success: true,
            message,
            in_wishlist,
            total_items: wishlist.items.length,
            medicine_id
        });
    } catch (error) {
        return res.status(500).json({
            success: false,
            message: "Failed to update wishlist.",
            error: error.message
        });
    }
};

// Add medicine to wishlist
exports.addToWishlist = async (req, res) => {
    try {
        const user_id = req.user.id;
        const { medicine_id } = req.body;

        if (!medicine_id) {
            return res.status(400).json({
                success: false,
                message: "Medicine ID is required."
            });
        }

        const medicine = await Medicine.findById(medicine_id);
        if (!medicine) {
            return res.status(404).json({
                success: false,
                message: "Medicine not found."
            });
        }

        let wishlist = await Wishlist.findOne({ user_id });

        if (!wishlist) {
            wishlist = new Wishlist({
                user_id,
                items: []
            });
        }

        const exists = wishlist.items.some(
            item => item.medicine_id.toString() === medicine_id.toString()
        );

        if (!exists) {
            wishlist.items.push({
                medicine_id,
                added_at: new Date()
            });
            await wishlist.save();
        }

        return res.status(200).json({
            success: true,
            message: "Medicine added to wishlist successfully.",
            total_items: wishlist.items.length,
            medicine_id
        });
    } catch (error) {
        return res.status(500).json({
            success: false,
            message: "Failed to add medicine to wishlist.",
            error: error.message
        });
    }
};

// Remove medicine from wishlist
exports.removeFromWishlist = async (req, res) => {
    try {
        const user_id = req.user.id;
        const { medicine_id } = req.params;

        const wishlist = await Wishlist.findOne({ user_id });

        if (!wishlist) {
            return res.status(200).json({
                success: true,
                message: "Wishlist is empty.",
                total_items: 0
            });
        }

        wishlist.items = wishlist.items.filter(
            item => item.medicine_id.toString() !== medicine_id.toString()
        );

        await wishlist.save();

        return res.status(200).json({
            success: true,
            message: "Medicine removed from wishlist.",
            total_items: wishlist.items.length,
            medicine_id
        });
    } catch (error) {
        return res.status(500).json({
            success: false,
            message: "Failed to remove medicine from wishlist.",
            error: error.message
        });
    }
};

// Clear entire wishlist
exports.clearWishlist = async (req, res) => {
    try {
        const user_id = req.user.id;

        const wishlist = await Wishlist.findOne({ user_id });

        if (wishlist) {
            wishlist.items = [];
            wishlist.doctors = [];
            await wishlist.save();
        }

        return res.status(200).json({
            success: true,
            message: "Wishlist cleared successfully.",
            total_items: 0,
            total_doctors: 0
        });
    } catch (error) {
        return res.status(500).json({
            success: false,
            message: "Failed to clear wishlist.",
            error: error.message
        });
    }
};

// Toggle doctor in wishlist (Add if absent, Remove if present)
exports.toggleDoctorWishlistItem = async (req, res) => {
    try {
        const user_id = req.user.id;
        const { doctor_id } = req.body;

        if (!doctor_id) {
            return res.status(400).json({
                success: false,
                message: "Doctor ID is required."
            });
        }

        const doctor = await Doctor.findById(doctor_id).select("_id");
        if (!doctor) {
            return res.status(404).json({
                success: false,
                message: "Doctor not found."
            });
        }

        let wishlist = await Wishlist.findOne({ user_id });

        if (!wishlist) {
            wishlist = new Wishlist({
                user_id,
                items: [],
                doctors: []
            });
        }

        if (!Array.isArray(wishlist.doctors)) {
            wishlist.doctors = [];
        }

        const existingIndex = wishlist.doctors.findIndex(
            item => item.doctor_id.toString() === doctor_id.toString()
        );

        let in_wishlist = false;
        let message = "";

        if (existingIndex > -1) {
            wishlist.doctors.splice(existingIndex, 1);
            in_wishlist = false;
            message = "Doctor removed from wishlist.";
        } else {
            wishlist.doctors.push({
                doctor_id,
                added_at: new Date()
            });
            in_wishlist = true;
            message = "Doctor added to wishlist.";
        }

        await wishlist.save();

        return res.status(200).json({
            success: true,
            message,
            in_wishlist,
            total_doctors: wishlist.doctors.length,
            doctor_id
        });
    } catch (error) {
        return res.status(500).json({
            success: false,
            message: "Failed to update doctor wishlist.",
            error: error.message
        });
    }
};

// Remove doctor from wishlist
exports.removeDoctorFromWishlist = async (req, res) => {
    try {
        const user_id = req.user.id;
        const { doctor_id } = req.params;

        const wishlist = await Wishlist.findOne({ user_id });

        if (!wishlist) {
            return res.status(200).json({
                success: true,
                message: "Wishlist is empty.",
                total_doctors: 0
            });
        }

        wishlist.doctors = (wishlist.doctors || []).filter(
            item => item.doctor_id.toString() !== doctor_id.toString()
        );

        await wishlist.save();

        return res.status(200).json({
            success: true,
            message: "Doctor removed from wishlist.",
            total_doctors: wishlist.doctors.length,
            doctor_id
        });
    } catch (error) {
        return res.status(500).json({
            success: false,
            message: "Failed to remove doctor from wishlist.",
            error: error.message
        });
    }
};
