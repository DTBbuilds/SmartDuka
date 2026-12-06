import { IsString, IsIn, Matches, MaxLength, MinLength } from 'class-validator';
import { EXPENSE_CATEGORIES, EXPENSE_METHODS } from '../expense.schema';
export class RecordExpenseDto {
 @Matches(/^[a-f0-9-]{36}$/i) requestId:string;
 @Matches(/^[A-Z]{3}$/) currency:string;
 @Matches(/^\d{1,12}(?:\.\d{1,3})?$/) amount:string;
 @IsIn(EXPENSE_CATEGORIES) category:string;
 @IsIn(EXPENSE_METHODS) method:string;
 @IsString() @MinLength(1) @MaxLength(160) description:string;
}
export class CorrectExpenseDto {
 @IsString() @MinLength(1) @MaxLength(160) reason:string;
}
