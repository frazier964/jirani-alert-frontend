const readline = require('node:readline')
const { initializeApp } = require('firebase-admin/app')
const { getAuth } = require('firebase-admin/auth')
const { getFirestore } = require('firebase-admin/firestore')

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
    throw new Error('Run this command from an interactive terminal so the password can be entered securely.')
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
  process.env.GCLOUD_PROJECT = PROJECT_ID
  process.env.FIREBASE_AUTH_EMULATOR_HOST = AUTH_EMULATOR_HOST
  process.env.FIRESTORE_EMULATOR_HOST = FIRESTORE_EMULATOR_HOST

  await Promise.all([
    assertEmulatorAvailable(AUTH_EMULATOR_HOST, 'Authentication'),
    assertEmulatorAvailable(FIRESTORE_EMULATOR_HOST, 'Firestore'),
  ])

  const email = (await prompt('Local admin email: ')).toLowerCase()
  const password = await promptHidden('Local admin password (hidden): ')
  const estateId = await prompt('Estate ID for this admin: ')

  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
    throw new Error('Enter a valid email address.')
  }
  if (password.length < 6) {
    throw new Error('The local admin password must be at least 6 characters.')
  }
  if (!estateId) {
    throw new Error('Estate ID is required.')
  }

  const confirmation = await prompt('Type CREATE LOCAL ADMIN to continue: ')
  if (confirmation !== 'CREATE LOCAL ADMIN') {
    throw new Error('Confirmation did not match; no account was created.')
  }

  initializeApp({ projectId: PROJECT_ID })
  const auth = getAuth()
  const db = getFirestore()
  let user = null

  try {
    user = await auth.createUser({
      email,
      password,
      emailVerified: true,
    })
    await auth.setCustomUserClaims(user.uid, { role: 'admin', estateId })
    await db.collection('profiles').doc(user.uid).create({
      email,
      role: 'admin',
      accountType: 'admin',
      accountStatus: 'active',
      emailVerified: true,
      estateId,
      authProvider: 'password',
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
    })
  } catch (error) {
    if (user) {
      try {
        await auth.deleteUser(user.uid)
      } catch (rollbackError) {
        console.error('Could not remove the partially created local account:', rollbackError.message)
      }
    }
    if (error.code === 'auth/email-already-exists') {
      throw new Error('That email already exists in the local Auth emulator; no changes were made.')
    }
    throw error
  }

  const profiles = await db.collection('profiles').where('estateId', '==', estateId).get()
  const responderCount = profiles.docs.filter((document) => {
    const profile = document.data() || {}
    return String(profile.role || profile.accountType || '').toLowerCase() === 'responder'
  }).length

  console.log(`Created local-only admin account for ${email}.`)
  console.log(`Responder profiles currently in this emulator estate: ${responderCount}. No responder records were created.`)
  console.log('Sign in at http://localhost:5173/login using the local admin email and password.')
}

main()
  .catch((error) => {
    console.error(error.message || error)
    process.exitCode = 1
  })
