'use server';

import { revalidatePath } from 'next/cache';
import mongoose from 'mongoose';
import dbConnect from '../mongodb';
import Student from '../../models/Student';
import Dojo from '../../models/Dojo';
import { auth } from '../../auth';
import { compareStudentsForExam } from '../constants/kyuRanks';
import {
  getAuthenticatedActiveEvaluatorUser,
  hasValidEvaluatorPinCookie,
  ensureCallEvaluatorPin
} from '../security/evaluatorAuth';

let DOJOS_SELECTOR_CACHE = { data: null, expiresAt: 0 };

/**
 * Obtiene todos los dojos registrados para el combobox, incluyendo la información de su Sensei.
 */
export async function getDojosForSelector() {
  try {
    if (DOJOS_SELECTOR_CACHE.data && Date.now() < DOJOS_SELECTOR_CACHE.expiresAt) {
      return DOJOS_SELECTOR_CACHE.data;
    }

    await dbConnect();
    const dojos = await Dojo.find({}).sort({ name: 1 }).lean();
    
    // Obtener conteo de estudiantes por cada dojo en una sola consulta agrupada
    const studentCounts = await Student.aggregate([
      { $group: { _id: '$dojoId', count: { $sum: 1 } } }
    ]);
    
    const countMap = {};
    studentCounts.forEach(item => {
      countMap[item._id?.toString()] = item.count;
    });

    const result = dojos.map(d => ({
      _id: d._id.toString(),
      id: d._id.toString(),
      idName: d.idName || '',
      name: d.name || '',
      province: d.province || '',
      sensei: d.sensei || '',
      senseiImage: d.senseiImage || '/images/dojos/default_sensei.jpg',
      rank: d.rank || 'Sensei',
      logo: d.logo || '/images/dojos/default_logo.jpg',
      email: d.email || '',
      phone: d.phone || '',
      address: d.address || '',
      studentCount: countMap[d._id.toString()] || 0
    }));

    DOJOS_SELECTOR_CACHE = { data: result, expiresAt: Date.now() + 30000 };
    return result;
  } catch (error) {
    console.error('Error en getDojosForSelector:', error);
    return [];
  }
}

/**
 * Determina el dojoId autorizado para la sesión actual.
 * Si el usuario es administrador general o editor, devuelve 'ALL_ALLOWED'.
 * Si el usuario es Sensei (admin de dojo), devuelve estrictamente el ID de su dojo asignado.
 * Si no está asignado a un dojo, devuelve null (bloqueo estricto de seguridad).
 */
async function getAuthorizedSenseiDojoId(session) {
  if (!session?.user) return null;
  if (session.user.role !== 'sensei') return 'ALL_ALLOWED';

  // 1. DojoId asignado explícitamente en el usuario
  if (session.user.dojoId && mongoose.Types.ObjectId.isValid(session.user.dojoId)) {
    return session.user.dojoId.toString();
  }

  // 2. Fallback buscando por email del Sensei en la colección Dojo
  if (session.user.email) {
    const dojo = await Dojo.findOne({
      email: { $regex: new RegExp(`^${session.user.email.trim()}$`, 'i') }
    }).lean();
    if (dojo) return dojo._id.toString();
  }

  return null;
}

/**
 * Obtiene todos los estudiantes registrados para un Dojo específico.
 * Si quien consulta es un Sensei, se verifica estrictamente que el dojoId solicitado coincida con su propio dojo.
 */
export async function getStudentsByDojo(dojoId) {
  try {
    await dbConnect();
    if (!dojoId || !mongoose.Types.ObjectId.isValid(dojoId)) {
      return [];
    }

    const session = await auth();
    if (session?.user && session.user.role === 'sensei') {
      const authorizedDojoId = await getAuthorizedSenseiDojoId(session);
      if (!authorizedDojoId || authorizedDojoId !== String(dojoId)) {
        console.warn(`[Seguridad ISKF] Bloqueado acceso a estudiantes del dojo ${dojoId} para Sensei: ${session.user.email}`);
        return [];
      }
    }

    const students = await Student.find({ dojoId: new mongoose.Types.ObjectId(dojoId) })
      .select('name birthDate currentRank dojoId dojoName photo status notes positiveAspects hasSpecialCondition specialCondition isPromotedForExam promotedAt createdAt updatedAt')
      .lean();

    const formatted = students.map(s => ({
      _id: s._id.toString(),
      id: s._id.toString(),
      name: s.name,
      birthDate: s.birthDate ? s.birthDate.toISOString() : null,
      currentRank: s.currentRank || '10° Kyu (Cinta Blanca)',
      dojoId: s.dojoId.toString(),
      dojoName: s.dojoName,
      photo: s.photo || '',
      status: s.status || 'active',
      notes: s.notes || '',
      positiveAspects: s.positiveAspects || '',
      hasSpecialCondition: Boolean(s.hasSpecialCondition),
      specialCondition: s.specialCondition || '',
      isPromotedForExam: Boolean(s.isPromotedForExam),
      promotedAt: s.promotedAt ? s.promotedAt.toISOString() : null,
      createdAt: s.createdAt ? s.createdAt.toISOString() : null,
      updatedAt: s.updatedAt ? s.updatedAt.toISOString() : null,
    }));

    return formatted.sort(compareStudentsForExam);
  } catch (error) {
    console.error('Error en getStudentsByDojo:', error);
    return [];
  }
}

/**
 * Versión ultraliviana de getStudentsByDojo para /admin/students (excluye blobs base64 de `photo`).
 * Reduce el payload de Dojo Kuma de ~2.20 MB a ~25 KB (90x más liviano).
 * Incluye `hasPhoto: true/false` para que el cliente hidrate las fotos desde Dexie o `/api/students/photos`.
 */
export async function getStudentsByDojoLight(dojoId) {
  try {
    await dbConnect();
    if (!dojoId || !mongoose.Types.ObjectId.isValid(dojoId)) {
      return [];
    }

    const session = await auth();
    if (session?.user && session.user.role === 'sensei') {
      const authorizedDojoId = await getAuthorizedSenseiDojoId(session);
      if (!authorizedDojoId || authorizedDojoId !== String(dojoId)) {
        console.warn(`[Seguridad ISKF] Bloqueado acceso a estudiantes del dojo ${dojoId} para Sensei: ${session.user.email}`);
        return [];
      }
    }

    const dojoObjId = new mongoose.Types.ObjectId(dojoId);
    const students = await Student.aggregate([
      { $match: { dojoId: dojoObjId } },
      {
        $project: {
          name: 1,
          birthDate: 1,
          currentRank: 1,
          dojoId: 1,
          dojoName: 1,
          status: 1,
          notes: 1,
          positiveAspects: 1,
          hasSpecialCondition: 1,
          specialCondition: 1,
          isPromotedForExam: 1,
          promotedAt: 1,
          createdAt: 1,
          updatedAt: 1,
          hasPhoto: {
            $gt: [{ $strLenCP: { $ifNull: ['$photo', ''] } }, 0]
          }
        }
      }
    ]);

    const formatted = students.map(s => ({
      _id: s._id.toString(),
      id: s._id.toString(),
      name: s.name,
      birthDate: s.birthDate ? new Date(s.birthDate).toISOString() : null,
      currentRank: s.currentRank || '10° Kyu (Cinta Blanca)',
      dojoId: s.dojoId.toString(),
      dojoName: s.dojoName,
      photo: '',
      hasPhoto: Boolean(s.hasPhoto),
      status: s.status || 'active',
      notes: s.notes || '',
      positiveAspects: s.positiveAspects || '',
      hasSpecialCondition: Boolean(s.hasSpecialCondition),
      specialCondition: s.specialCondition || '',
      isPromotedForExam: Boolean(s.isPromotedForExam),
      promotedAt: s.promotedAt ? new Date(s.promotedAt).toISOString() : null,
      createdAt: s.createdAt ? new Date(s.createdAt).toISOString() : null,
      updatedAt: s.updatedAt ? new Date(s.updatedAt).toISOString() : null,
    }));

    return formatted.sort(compareStudentsForExam);
  } catch (error) {
    console.error('Error en getStudentsByDojoLight:', error);
    return [];
  }
}

function parseBirthDate(val) {
  if (!val) return null;
  if (val instanceof Date) return isNaN(val.getTime()) ? null : val;
  const str = String(val).trim();

  // Si viene en formato ISO (ej. 2026-02-20T00:00:00.000Z)
  if (str.includes('T')) {
    const d = new Date(str);
    if (!isNaN(d.getTime())) return d;
  }

  // Formato DD/MM/AAAA o DD-MM-AAAA
  const dmyMatch = str.match(/^(\d{1,2})[/-](\d{1,2})[/-](\d{4})$/);
  if (dmyMatch) {
    const day = parseInt(dmyMatch[1], 10);
    const month = parseInt(dmyMatch[2], 10) - 1;
    const year = parseInt(dmyMatch[3], 10);
    const d = new Date(Date.UTC(year, month, day, 12, 0, 0));
    return isNaN(d.getTime()) ? null : d;
  }

  // Formato YYYY-MM-DD
  const ymdMatch = str.match(/^(\d{4})[/-](\d{1,2})[/-](\d{1,2})/);
  if (ymdMatch) {
    const year = parseInt(ymdMatch[1], 10);
    const month = parseInt(ymdMatch[2], 10) - 1;
    const day = parseInt(ymdMatch[3], 10);
    const d = new Date(Date.UTC(year, month, day, 12, 0, 0));
    return isNaN(d.getTime()) ? null : d;
  }

  const d = new Date(str);
  return isNaN(d.getTime()) ? null : d;
}

/**
 * Crea un nuevo estudiante asociado a un dojo.
 */
export async function createStudent(data) {
  try {
    const session = await auth();
    if (!session?.user) {
      return { success: false, error: 'No autorizado. Se requiere iniciar sesión.' };
    }

    await dbConnect();

    const { 
      name, 
      birthDate, 
      currentRank, 
      dojoId, 
      notes, 
      photo,
      positiveAspects,
      hasSpecialCondition,
      specialCondition 
    } = data;

    if (!name || !name.trim()) {
      return { success: false, error: 'El nombre del estudiante es obligatorio.' };
    }

    let parsedBirthDate = null;
    if (birthDate && birthDate !== 'No registrada' && birthDate !== 'No indicada') {
      parsedBirthDate = parseBirthDate(birthDate);
      if (!parsedBirthDate) {
        return { success: false, error: 'Fecha de nacimiento inválida. Debe ser en formato DD/MM/AAAA.' };
      }
    }

    let effectiveDojoId = dojoId;
    if (session.user.role === 'sensei') {
      const authorizedDojoId = await getAuthorizedSenseiDojoId(session);
      if (!authorizedDojoId || authorizedDojoId === 'ALL_ALLOWED') {
        return { success: false, error: 'Tu usuario de Sensei no tiene un dojo oficial asignado para registrar alumnos.' };
      }
      effectiveDojoId = authorizedDojoId;
    }

    if (!effectiveDojoId || !mongoose.Types.ObjectId.isValid(effectiveDojoId)) {
      return { success: false, error: 'Debe especificar un dojo válido.' };
    }

    const dojo = await Dojo.findById(effectiveDojoId).lean();
    if (!dojo) {
      return { success: false, error: 'El dojo seleccionado no existe.' };
    }

    const hasSpecial = Boolean(hasSpecialCondition);
    const trimmedSpecial = (specialCondition || '').trim();

    const newStudent = await Student.create({
      name: name.trim(),
      birthDate: parsedBirthDate,
      currentRank: currentRank || '10° Kyu (Cinta Blanca)',
      dojoId: new mongoose.Types.ObjectId(effectiveDojoId),
      dojoName: dojo.name,
      photo: photo ? photo.trim() : '',
      notes: notes ? notes.trim() : '',
      positiveAspects: positiveAspects ? positiveAspects.trim() : '',
      hasSpecialCondition: hasSpecial,
      specialCondition: hasSpecial ? (trimmedSpecial || 'Condición especial') : '',
      status: 'active'
    });

    revalidatePath('/admin/examinations/technical');
    revalidatePath('/admin/students');

    return {
      success: true,
      student: {
        _id: newStudent._id.toString(),
        id: newStudent._id.toString(),
        name: newStudent.name,
        birthDate: newStudent.birthDate ? newStudent.birthDate.toISOString() : null,
        currentRank: newStudent.currentRank,
        dojoId: newStudent.dojoId.toString(),
        dojoName: newStudent.dojoName,
        photo: newStudent.photo || '',
        status: newStudent.status,
        notes: newStudent.notes,
        positiveAspects: newStudent.positiveAspects,
        hasSpecialCondition: newStudent.hasSpecialCondition,
        specialCondition: newStudent.specialCondition,
        isPromotedForExam: Boolean(newStudent.isPromotedForExam),
        promotedAt: newStudent.promotedAt ? newStudent.promotedAt.toISOString() : null
      }
    };
  } catch (error) {
    console.error('Error en createStudent:', error);
    return { success: false, error: error.message || 'Error al registrar el estudiante en la base de datos.' };
  }
}

/**
 * Actualiza los datos de un estudiante existente.
 */
export async function updateStudent(id, data) {
  try {
    // Autenticación estricta: exige sesión Google válida + usuario activo en colección Users
    const authCheck = await getAuthenticatedActiveEvaluatorUser();
    if (!authCheck.ok) {
      return { success: false, error: authCheck.error || 'No autorizado.' };
    }

    const { session, user, isAdmin, isEditor } = authCheck;

    await dbConnect();

    if (!id || !mongoose.Types.ObjectId.isValid(id)) {
      return { success: false, error: 'Identificador de estudiante inválido.' };
    }

    if (!isAdmin && !isEditor) {
      // Un Sensei autenticado y activo puede editar:
      // 1) Estudiantes de su propio dojo, O
      // 2) Estudiantes pertenecientes a una convocatoria activa donde él es sinodal verificado con PIN
      const authorizedDojoId = await getAuthorizedSenseiDojoId(session);
      const student = await Student.findById(id).lean();
      if (!student) {
        return { success: false, error: 'Estudiante no encontrado.' };
      }

      const isOwnDojoStudent = Boolean(authorizedDojoId && student.dojoId?.toString() === authorizedDojoId);
      let isAuthorizedByActiveCall = false;

      if (!isOwnDojoStudent && data?.callId && mongoose.Types.ObjectId.isValid(data.callId)) {
        const TechnicalExamCall = (await import('../../models/TechnicalExamCall')).default;
        const call = await TechnicalExamCall.findById(data.callId).lean();
        if (call && call.status !== 'cerrado' && (call.isUnlocked || call.status === 'en_tatami')) {
          const isInTribunal = Array.isArray(call.evaluators) && call.evaluators.some(
            e => String(e.email || '').trim().toLowerCase() === user.email
          );
          const studentInCall =
            (call.aspirants || []).some(a => String(a.studentId) === String(id)) ||
            (call.schedules || []).some(s => (s.studentIds || []).some(sid => String(sid) === String(id)));

          if (isInTribunal && studentInCall) {
            const expectedPin = await ensureCallEvaluatorPin(call, TechnicalExamCall);
            isAuthorizedByActiveCall = await hasValidEvaluatorPinCookie({
              callId: call._id.toString(),
              email: user.email,
              pin: expectedPin
            });
          }
        }
      }

      if (!isOwnDojoStudent && !isAuthorizedByActiveCall) {
        return { success: false, error: 'No tienes autorización para modificar estudiantes de otro dojo.' };
      }
    }

    const updateFields = {};
    if (data.name !== undefined) updateFields.name = data.name.trim();
    if (data.birthDate !== undefined) {
      if (!data.birthDate || data.birthDate === 'No registrada' || data.birthDate === 'No indicada') {
        updateFields.birthDate = null;
      } else {
        const parsed = parseBirthDate(data.birthDate);
        if (!parsed) {
          return { success: false, error: 'Fecha de nacimiento inválida. Debe ser en formato DD/MM/AAAA.' };
        }
        updateFields.birthDate = parsed;
      }
    }
    if (data.currentRank !== undefined) updateFields.currentRank = data.currentRank;
    if (data.notes !== undefined) updateFields.notes = (data.notes || '').trim();
    if (data.photo !== undefined) updateFields.photo = (data.photo || '').trim();
    if (data.status !== undefined) updateFields.status = data.status;
    if (data.positiveAspects !== undefined) updateFields.positiveAspects = (data.positiveAspects || '').trim();
    
    if (data.hasSpecialCondition !== undefined) {
      const isSpecial = Boolean(data.hasSpecialCondition);
      updateFields.hasSpecialCondition = isSpecial;
      if (isSpecial) {
        const rawSpecial = data.specialCondition !== undefined ? (data.specialCondition || '').trim() : '';
        updateFields.specialCondition = rawSpecial || 'Condición especial';
      } else {
        updateFields.specialCondition = '';
      }
    } else if (data.specialCondition !== undefined) {
      updateFields.specialCondition = (data.specialCondition || '').trim();
    }

    const updated = await Student.findByIdAndUpdate(
      id,
      { $set: updateFields },
      { new: true, runValidators: true }
    ).lean();

    if (!updated) {
      return { success: false, error: 'Estudiante no encontrado.' };
    }

    // Sincronizar nombre y grado en convocatorias donde esté el estudiante
    try {
      const TechnicalExamCall = (await import('../../models/TechnicalExamCall')).default;
      if (TechnicalExamCall) {
        await TechnicalExamCall.updateMany(
          { 'aspirants.studentId': new mongoose.Types.ObjectId(id) },
          {
            $set: {
              'aspirants.$[elem].studentName': updated.name,
              'aspirants.$[elem].currentRank': updated.currentRank,
              'aspirants.$[elem].hasSpecialCondition': updated.hasSpecialCondition,
              'aspirants.$[elem].specialCondition': updated.specialCondition,
              'aspirants.$[elem].positiveAspects': updated.positiveAspects,
              'aspirants.$[elem].birthDate': updated.birthDate
            }
          },
          { arrayFilters: [{ 'elem.studentId': new mongoose.Types.ObjectId(id) }] }
        );
      }
    } catch (syncErr) {
      console.warn('Error al sincronizar aspirante en convocatorias:', syncErr);
    }

    revalidatePath('/admin/examinations/technical');
    revalidatePath('/admin/students');
    revalidatePath('/evaluar', 'layout');

    return {
      success: true,
      student: {
        _id: updated._id.toString(),
        id: updated._id.toString(),
        name: updated.name,
        birthDate: updated.birthDate ? updated.birthDate.toISOString() : null,
        currentRank: updated.currentRank,
        dojoId: updated.dojoId.toString(),
        dojoName: updated.dojoName,
        photo: updated.photo || '',
        status: updated.status,
        notes: updated.notes,
        positiveAspects: updated.positiveAspects,
        hasSpecialCondition: Boolean(updated.hasSpecialCondition || (updated.specialCondition && updated.specialCondition.trim().length > 0)),
        specialCondition: updated.specialCondition,
        isPromotedForExam: Boolean(updated.isPromotedForExam),
        promotedAt: updated.promotedAt ? updated.promotedAt.toISOString() : null
      }
    };
  } catch (error) {
    console.error('Error en updateStudent:', error);
    return { success: false, error: error.message || 'Error al actualizar estudiante.' };
  }
}

/**
 * Elimina a un estudiante.
 */
export async function deleteStudent(id) {
  try {
    const session = await auth();
    if (!session?.user) {
      return { success: false, error: 'No autorizado.' };
    }

    await dbConnect();

    if (!id || !mongoose.Types.ObjectId.isValid(id)) {
      return { success: false, error: 'Identificador inválido.' };
    }

    if (session.user.role === 'sensei') {
      const authorizedDojoId = await getAuthorizedSenseiDojoId(session);
      const student = await Student.findById(id).lean();
      if (!student || student.dojoId?.toString() !== authorizedDojoId) {
        return { success: false, error: 'No tienes autorización para eliminar estudiantes de otro dojo.' };
      }
    }

    await Student.findByIdAndDelete(id);

    revalidatePath('/admin/examinations/technical');
    return { success: true };
  } catch (error) {
    console.error('Error en deleteStudent:', error);
    return { success: false, error: error.message || 'Error al eliminar estudiante.' };
  }
}

/**
 * Alterna el estado de postulación/matrícula a examen de un estudiante (Listo para examen).
 */
export async function toggleStudentExamPromotion(studentId, isPromoted) {
  try {
    const session = await auth();
    if (!session?.user) {
      return { success: false, error: 'No autorizado.' };
    }

    await dbConnect();

    if (!studentId || !mongoose.Types.ObjectId.isValid(studentId)) {
      return { success: false, error: 'Identificador de estudiante inválido.' };
    }

    if (session.user.role === 'sensei') {
      const authorizedDojoId = await getAuthorizedSenseiDojoId(session);
      const student = await Student.findById(studentId).lean();
      if (!student || student.dojoId?.toString() !== authorizedDojoId) {
        return { success: false, error: 'No tienes autorización para postular estudiantes de otro dojo.' };
      }
    }

    const updated = await Student.findByIdAndUpdate(
      studentId,
      {
        $set: {
          isPromotedForExam: Boolean(isPromoted),
          promotedAt: isPromoted ? new Date() : null
        }
      },
      { new: true }
    ).lean();

    if (!updated) {
      return { success: false, error: 'Estudiante no encontrado.' };
    }

    revalidatePath('/admin/examinations/technical');
    revalidatePath('/admin/students');

    return {
      success: true,
      isPromotedForExam: Boolean(updated.isPromotedForExam),
      promotedAt: updated.promotedAt ? updated.promotedAt.toISOString() : null
    };
  } catch (error) {
    console.error('Error en toggleStudentExamPromotion:', error);
    return { success: false, error: error.message || 'Error al actualizar estado para examen.' };
  }
}

/**
 * Alterna el estado de postulación/matrícula a examen para todos o un subconjunto de estudiantes de un dojo.
 * Permite al Sensei o Administrador enlistar/postular a todos los alumnos con un solo clic ("Marcar todos").
 *
 * @param {string} dojoId - Identificador del dojo objetivo
 * @param {boolean} isPromoted - true para marcar todos, false para desmarcar todos
 * @param {string[]} [studentIds] - Opcional: lista de IDs de estudiantes específicos a marcar (ej. filtrados)
 */
export async function toggleAllStudentsExamPromotion(dojoId, isPromoted, studentIds = null) {
  try {
    const session = await auth();
    if (!session?.user) {
      return { success: false, error: 'No autorizado. Se requiere iniciar sesión.' };
    }

    await dbConnect();

    if (!dojoId || !mongoose.Types.ObjectId.isValid(dojoId)) {
      return { success: false, error: 'Identificador de dojo inválido.' };
    }

    if (session.user.role === 'sensei') {
      const authorizedDojoId = await getAuthorizedSenseiDojoId(session);
      if (!authorizedDojoId || authorizedDojoId !== String(dojoId)) {
        return { success: false, error: 'No tienes autorización para modificar estudiantes de otro dojo.' };
      }
    }

    const query = {
      dojoId: new mongoose.Types.ObjectId(dojoId)
    };

    if (Array.isArray(studentIds) && studentIds.length > 0) {
      const validIds = studentIds
        .filter(id => mongoose.Types.ObjectId.isValid(id))
        .map(id => new mongoose.Types.ObjectId(id));
      if (validIds.length > 0) {
        query._id = { $in: validIds };
      }
    }

    const result = await Student.updateMany(
      query,
      {
        $set: {
          isPromotedForExam: Boolean(isPromoted),
          promotedAt: isPromoted ? new Date() : null
        }
      }
    );

    revalidatePath('/admin/examinations/technical');
    revalidatePath('/admin/students');

    return {
      success: true,
      modifiedCount: result.modifiedCount || 0,
      isPromoted: Boolean(isPromoted)
    };
  } catch (error) {
    console.error('Error en toggleAllStudentsExamPromotion:', error);
    return { success: false, error: error.message || 'Error al actualizar masivamente a los estudiantes.' };
  }
}
