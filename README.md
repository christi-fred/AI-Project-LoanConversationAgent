# Project Name: Vehicle Loan Application Chatbot

Team Members: 1 (Christina Stephen)

# Project Video: https://youtu.be/VuWs0zR4-lQ

# Project Link: https://vehicle-financing-personal-agent.ai.studio/

https://github.com/christi-fred/AI-Project-LoanConversationAgent


# Project Description: 
The Auto Loan Application Conversational AI Agent streamlines the end-to-end vehicle financing process by guiding customers through the collection of personal, employment, income, and loan-related information required to complete a loan application. The agent automatically creates and submits the application, routes it to underwriting and compliance review, and supports the progression of approved or conditionally approved applications through the closing and funding stages. Throughout the loan lifecycle, the chatbot provides real-time assistance by answering customer questions, delivering status updates, and facilitating a seamless application experience.

The solution supports financing for new and used vehicle purchases, loan refinancing, and existing loan payoff transactions.

# Problem Statement: 
The traditional auto loan application process is often time-consuming and complex for both customers and lending personnel. Customers may abandon applications due to lengthy forms, unclear requirements, or delayed responses. Loan processing teams frequently encounter incomplete applications, data entry errors, duplicate information, and missing documentation, which can slow underwriting and approval decisions.

Additionally, limited visibility into application status generates customer inquiries that require manual intervention, while repetitive pre-screening activities and routine support requests reduce the productivity of processing, underwriting, and compliance teams.

# Solution: 
The Auto Loan Application Conversational AI Agent enhances both customer experience and operational efficiency by providing an intelligent, guided, and automated application process. The chatbot helps customers complete applications accurately, validates information in real time, and ensures that required data and documentation are collected upfront.

By automating application intake, workflow routing, status updates, and common customer inquiries, the solution reduces processing delays, minimizes manual effort, and improves application completion rates. The AI agent also delivers timely assistance throughout the loan journey, enabling faster decision-making, improved customer satisfaction, and increased efficiency for loan processing, underwriting, compliance, and funding teams.

#Proposal: 
Vibe coding for vehicle loan application chatbot agentic workflow.
	
	1) Architecture:
		Customer
		│
		▼
	Web / Mobile UI
		│
		▼
	Loan Application Agent (LLM)
		│
		├── Identity Verification
		├── Income Verification
		├── Credit Score Service
		├── Vehicle Valuation Service
		├── Compliance/Fraud Detection
		├── Loan Decision Engine
		└── Documents upload
	
		
	2) Multi-agent design 
	
		START
		  │
		  ▼
		Customer Experience Agent
		  │
		  ▼
		Underwriting & Credit Decisioning Agent
		  │
		  ▼
		Closing & Funding Agent
		  │
		  ▼
		Servicing & Collections Agent
		  │
		  ▼
		Loan Completion Agent
		  │
		  ▼
		END
	
	
	3)Set up agent workflow
		START
		  │
		  ▼
		Greeting
		  │
		  ▼
		Collect Personal Information
		  │
		  ▼
		Collect Employment Information
		  │
		  ▼
		Collect Income Information
		  │
		  ▼
		Collect Vehicle Information
		  │
		  ▼
		Calculate Eligibility
		  │
		  ▼
		Present Loan Decision
		  │
		  ▼
		Generate Application Summary
		  │
		  ▼
		END
		
	4) Set up Conversational Design
			Phase 1: 
			Greeting -> Personal Information-> Vehicle Information ->Credrit Decisioning->Underwriting->Closing->End
			Phase 2: 
			Greeting -> Personal Information-> Vehicle Information ->Credrit Decisioning->Underwriting->Closing->Service & Collections->Loan Completion->End
		
	6) Capture Agent States to answer FAQA
		
	7) Tech stack: AIstudio + FastAPI + OpenAI/Azure OpenAI + React

# Instructions: 	
1) Click on the Project link to navigate to the user interface of the LLM conversational agent:
2) Enter prompts on text box to create a new financing application for new vehicle or ask followup questions
3) Select saved applications tab to review previously completed or incomplete applications.
4) Resume incomplete applications to test workflows.
