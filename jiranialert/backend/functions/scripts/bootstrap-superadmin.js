const readline = require('node:readline')
const { applicationDefault, initializeApp } = require('firebase-admin/app')
const { getAuth } = require('firebase-admin/auth')
const { FieldValue, getFirestore } = require('firebase-admin/firestore')

const PROJECT_ID = 'jiranialert'
const AUTH_EMULATOR_HOST = '127.0.0.1:9099'
const FIRESTORE_EMULATOR_HOST = '127.0.0.1:9001'

function prompt(question) {
  const interfaceInstance = readline.createInterface({
    input: process.stdin,
    output: process.stdout,
  })

  return new Promise((resolve) => {
    interfaceInstance.question(question, (answer) => {
      interfaceInstance.close()
      resolve(answer.trim())
    })
  })
}

function promptHidden(question) {
  const input = process.stdin
  if (!input.isTTY || typeof input.setRawMode !== 'function') {
    throw new Error('Run this command from an interactive terminal so the password is not echoed.')
  }

  return new Promise((resolve, reject) => {
    let value = ''
    const finish = (error) => {
      input.removeListener('data', onData)
      input.setRawMode(false)
      input.pause()
      process.stdout.write('\n')
      if (error) reject(error)
      else resolve(value)
    }

    const onData = (chunk) => {
      for (const character of chunk.toString()) {
        if (character === '\u0003') {
          finish(new Error('Cancelled.'))
          return
        }
        if (character === '\r' || character === '\n') {
          finish()
          return
        }
        if (character === '\u007f' || character === '\b') {
          value = value.slice(0, -1)
        } else if (character >= ' ') {
          value += character
        }
      }
    }

    process.stdout.write(question)
    input.setRawMode(true)
    input.resume()
    input.on('data', onData)
  })
}

async function assertEmulatorAvailable(host, label) {
  try {
    await fetch(`http://${host}/`, { signal: AbortSignal.timeout(3000) })
  } catch {
    throw new Error(`${label} emulator is not reachable at ${host}. Start the local Firebase emulators first.`)
  }
}

async function main() {
  const target = (await prompt('Target environment (emulator/production): ')).toLowerCase()
  if (!['emulator', 'production'].includes(target)) {
    throw new Error('Choose emulator or production.')
  }

  if (target === 'emulator') {
    process.env.GCLOUD_PROJECT = PROJECT_ID
    process.env.FIREBASE_AUTH_EMULATOR_HOST = AUTH_EMULATOR_HOST
    process.env.FIRESTORE_EMULATOR_HOST = FIRESTORE_EMULATOR_HOST
    await Promise.all([
      assertEmulatorAvailable(AUTH_EMULATOR_HOST, 'Authentication'),
      assertEmulatorAvailable(FIRESTORE_EMULATOR_HOST, 'Firestore'),
    ])
  } else {
    if (process.env.FIREBASE_AUTH_EMULATOR_HOST || process.env.FIRESTORE_EMULATOR_HOST) {
      throw new Error('Emulator environment variables are set. Clear them before choosing production.')
    }
    const confirmation = await prompt(`Type PROVISION SUPERADMIN IN ${PROJECT_ID} to continue: `)
    if (confirmation !== `PROVISION SUPERADMIN IN ${PROJECT_ID}`) {
      throw new Error('Production confirmation did not match; no account was changed.')
    }
  }

  const email = (await prompt('Superadmin email: ')).trim().toLowerCase()
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
    throw new Error('Enter a valid email address.')
  }
  if ((await prompt('Type I CONTROL THIS EMAIL to confirm ownership: ')) !== 'I CONTROL THIS EMAIL') {
    throw new Error('Email ownership confirmation did not match; no account was changed.')
  }

  initializeApp({
    projectId: PROJECT_ID,
    ...(target === 'production' ? { credential: applicationDefault() } : {}),
  })
  const auth = getAuth()
  const db = getFirestore()
  const singletonRef = db.collection('systemConfig').doc('superadmin')
  const existingSingleton = await singletonRef.get()

  let user = null
  let userCreated = false
  try {
    user = await auth.getUserByEmail(email)
  } catch (error) {
    if (error.code !== 'auth/user-not-found') throw error
  }

  const elevatedProfiles = await Promise.all([
    db.collection('profiles').where('role', '==', 'superadmin').get(),
    db.collection('profiles').where('accountType', '==', 'superadmin').get(),
  ])
  if (elevatedProfiles.some((snapshot) => snapshot.docs.some((profile) => profile.id !== user?.uid))) {
    throw new Error('A different superadmin profile already exists for this Firebase project.')
  }

  if (existingSingleton.exists && existingSingleton.data()?.uid !== user?.uid) {
    throw new Error('A different superadmin is already configured for this Firebase project.')
  }

  if (!user) {
    const password = await promptHidden('New superadmin password (hidden): ')
    const confirmation = await promptHidden('Re-enter the new password (hidden): ')
    if (password.length < 12) {
      throw new Error('Use a new password with at least 12 characters.')
    }
    if (password !== confirmation) {
      throw new Error('Passwords did not match; no account was created.')
    }
    user = await auth.createUser({ email, password, emailVerified: true })
    userCreated = true
  } else if ((await prompt('Existing Auth user found. Type PROMOTE EXISTING ACCOUNT to continue: ')) !== 'PROMOTE EXISTING ACCOUNT') {
    throw new Error('Promotion confirmation did not match; no account was changed.')
  }

  try {
    if (!userCreated && !user.emailVerified) {
      user = await auth.updateUser(user.uid, { emailVerified: true })
    }

    await db.runTransaction(async (transaction) => {
      const singleton = await transaction.get(singletonRef)
      if (singleton.exists && singleton.data()?.uid !== user.uid) {
        throw new Error('A different superadmin was configured concurrently; no role was granted.')
      }
      transaction.set(singletonRef, {
        uid: user.uid,
        email,
        projectId: PROJECT_ID,
        updatedAt: FieldValue.serverTimestamp(),
        ...(singleton.exists ? {} : { createdAt: FieldValue.serverTimestamp() }),
      }, { merge: true })
    })

    await auth.setCustomUserClaims(user.uid, { role: 'superadmin' })
    await db.collection('profiles').doc(user.uid).set({
      uid: user.uid,
      email,
      role: 'superadmin',
      accountType: 'superadmin',
      accountStatus: 'active',
      emailVerified: true,
      ...(userCreated ? { authProvider: 'password' } : {}),
      updatedAt: FieldValue.serverTimestamp(),
      estateId: FieldValue.delete(),
      assignedEstateId: FieldValue.delete(),
    }, { merge: true })
  } catch (error) {
    if (user && !existingSingleton.exists) {
      const cleanupErrors = []
      try {
        const singleton = await singletonRef.get()
        if (singleton.exists && singleton.data()?.uid === user.uid) await singletonRef.delete()
      } catch (cleanupError) {
        cleanupErrors.push(cleanupError)
      }
      if (userCreated) {
        try {
          await db.collection('profiles').doc(user.uid).delete()
        } catch (cleanupError) {
          cleanupErrors.push(cleanupError)
        }
        try {
          await auth.deleteUser(user.uid)
        } catch (cleanupError) {
          cleanupErrors.push(cleanupError)
        }
      }
      if (cleanupErrors.length) {
        console.error('Provisioning rollback was incomplete:', cleanupErrors.map((cleanupError) => cleanupError.message).join('; '))
      }
    }
    throw error
  }

  console.log(`Superadmin configured for ${email} in ${target} (${PROJECT_ID}).`)
  console.log(target === 'emulator'
    ? 'Open the local app and sign in using the password entered in this terminal.'
    : 'Use the deployed updated app and Functions, then sign in afresh to refresh token claims.')
}

main().catch((error) => {
  console.error(error.message || error)
  process.exitCode = 1
})
