import { ContentState, PageHeader, Text } from '../../components/editorial.jsx'
import { EnquiryForm } from '../../components/enquiry-form.jsx'
import { apiBaseUrl } from '../../lib/config.js'
import { getPublicContent } from '../../lib/cms.js'

export const metadata = { title: 'Contact', description: 'View school contact information or send an enquiry.' }

export default async function Contact() {
  const result = await getPublicContent('settings')
  return <>
    <PageHeader title="Contact" description="Find school office information or send the school a question." />
    <div className="container section contact-grid">
      <section id="school-office" className="office">
        <h2>School office</h2>
        {result.data?.length ? result.data.map(item => (
          <section key={item._id}>
            {item.title.toLowerCase() !== 'school office' && <h3>{item.title}</h3>}
            <Text>{item.body}</Text>
          </section>
        )) : <ContentState>{result.kind === 'ok' ? 'The school has not published contact details yet.' :
          'School office information is temporarily unavailable.'}</ContentState>}
      </section>
      <section className="enquiry" id="enquiry">
        <h2>Make an enquiry</h2>
        {apiBaseUrl() ? <><p>All fields are required.</p><EnquiryForm /></> :
          <ContentState>The enquiry service is temporarily unavailable.</ContentState>}
      </section>
    </div>
  </>
}
