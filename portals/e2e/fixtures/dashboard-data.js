export const studentDashboard = {
  name: 'Mock Student',
  section: 'Grade 8 · A',
  rollNo: 'S-008',
  attendancePercent: 92.5,
  latestResult: null,
  assignments: 3,
}

export const publishedResult = {
  name: 'Published midterm',
  subject: 'Science',
  date: '2026-08-15',
  marksObtained: 45,
  maxMarks: 50,
  isAbsent: false,
  percentage: 90,
  grade: 'A+',
}

export const child = {
  a: '200000000000000000000001',
  b: '200000000000000000000002',
  unrelated: '200000000000000000000003',
}

export const childNames = {
  [child.a]: 'Synthetic Child A',
  [child.b]: 'Synthetic Child B',
  [child.unrelated]: 'Synthetic Child C',
}

export const parentEmails = {
  primary: 'parent@school.test',
  other: 'other-parent@school.test',
  empty: 'empty-parent@school.test',
}

export function parentFixtures() {
  const users = {
    [parentEmails.primary]: { _id: '100000000000000000000001', name: 'Mock parent', role: 'parent' },
    [parentEmails.other]: { _id: '100000000000000000000002', name: 'Mock other parent', role: 'parent' },
    [parentEmails.empty]: { _id: '100000000000000000000003', name: 'Mock empty parent', role: 'parent' },
  }
  const links = new Map([
    [users[parentEmails.primary]._id, [child.a, child.b]],
    [users[parentEmails.other]._id, [child.unrelated]],
    [users[parentEmails.empty]._id, []],
  ])
  const missingEnrollment = new Set([child.unrelated])

  return {
    users,
    linkedIds: (user) => links.get(user._id),
    missingEnrollment,
    revoke(email, id) {
      const { _id } = users[email]
      links.set(_id, links.get(_id).filter((linkedId) => linkedId !== id))
    },
    children(user) {
      return links.get(user._id).map((id) => ({
        _id: '3' + id.slice(1),
        parentId: user._id,
        studentId: { _id: id, name: childNames[id] },
        relation: 'guardian',
        archived: false,
      }))
    },
    dashboard(id) {
      return {
        ...studentDashboard,
        name: childNames[id],
        rollNo: 'CH-' + id.at(-1),
        duePaise: id === child.a ? 37_501 : 0,
      }
    },
  }
}
