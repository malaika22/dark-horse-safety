-- When the form that an extra form request added has to be in. Only adds an empty column: empty means before the closeout, as it was.
ALTER TABLE "AdditionalFormRequest" ADD COLUMN "stage" "FormStage";
